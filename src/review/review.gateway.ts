import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { Telemetry, type SpanHandle } from '../observability/telemetry';
import { outcomeOf, ReviewService, type ReviewResult } from './review.service';
import {
  clientMessageSchema,
  MAX_FRAME_BYTES,
  type ClientMessage,
  type PresenceEntry,
  type ServerMessage,
} from './review.types';

export const REVIEW_WS_PATH = '/review/ws';
/** Name of the one Nest message every raw frame is routed to; see `createReviewWsAdapter`. */
export const FRAME_EVENT = 'frame';
const SNAPSHOT_AUDIT = 50;

interface Session {
  id: string;
  /** Set by `join`; a session without a name is not part of presence and gets no broadcasts. */
  name?: string;
  ticketId: string | null;
  editing: boolean;
}

const OPEN = 1;

/**
 * The live review socket (F26). Every frame arrives as a raw string (see `createReviewWsAdapter`),
 * is parsed and validated here, and is answered with a typed message, so malformed frames get an
 * `error` instead of being dropped silently (AC-X1). Reviewer names come from `join` on the
 * connection, never from later messages (AC-T1).
 */
@WebSocketGateway({ path: REVIEW_WS_PATH, maxPayload: MAX_FRAME_BYTES })
export class ReviewGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(ReviewGateway.name);
  private readonly sessions = new Map<WebSocket, Session>();

  constructor(
    private readonly review: ReviewService,
    private readonly telemetry: Telemetry,
  ) {}

  handleConnection(client: WebSocket): void {
    this.sessions.set(client, { id: randomUUID(), ticketId: null, editing: false });
  }

  handleDisconnect(client: WebSocket): void {
    const session = this.sessions.get(client);
    this.sessions.delete(client);
    if (session?.name) this.broadcastPresence();
  }

  @SubscribeMessage(FRAME_EVENT)
  onFrame(
    @ConnectedSocket() client: WebSocket,
    @MessageBody() frame: unknown,
  ): Promise<ServerMessage | undefined> {
    return this.telemetry.span('review.socket.message', {}, async (span) => {
      const parsed = parseFrame(frame);
      if (!parsed.ok) {
        span.setAttributes({ 'ws.message_type': 'invalid', 'ws.outcome': 'invalid' });
        return { type: 'error', code: 'invalid_message', message: parsed.message };
      }
      const message = parsed.message;
      span.setAttributes({ 'ws.message_type': message.type });
      const reply = await this.handle(client, message, span);
      span.setAttributes({
        'ws.outcome':
          reply?.type === 'error' || (reply?.type === 'ack' && !reply.ok) ? 'refused' : 'ok',
      });
      return reply;
    });
  }

  private async handle(
    client: WebSocket,
    message: ClientMessage,
    span: SpanHandle,
  ): Promise<ServerMessage | undefined> {
    const session = this.sessions.get(client);
    if (!session) return undefined;

    if (message.type === 'join') {
      session.name = message.name;
      this.broadcastPresence(client);
      return {
        type: 'snapshot',
        you: { id: session.id, name: message.name },
        tickets: await this.review.listTickets(),
        presence: this.presence(),
        audit: await this.review.listAudit({ limit: SNAPSHOT_AUDIT }),
      };
    }

    const name = session.name;
    if (!name) {
      return { type: 'error', code: 'not_joined', message: 'Send "join" with a name first.' };
    }

    if (message.type === 'view') {
      session.ticketId = message.ticketId;
      session.editing = message.ticketId !== null && message.editing;
      this.broadcastPresence(client);
      return undefined;
    }

    const result = await this.telemetry.span(
      'review.action',
      { 'review.action': message.type, 'review.ticket_id': message.ticketId },
      async (actionSpan) => {
        const outcome =
          message.type === 'edit'
            ? await this.review.edit(name, message.ticketId, message.baseVersion, message.draft)
            : await this.review.decide(name, message.ticketId, message.baseVersion, message.type);
        actionSpan.setAttributes({ 'review.outcome': outcomeOf(outcome) });
        return outcome;
      },
    );
    span.setAttributes({ 'review.outcome': outcomeOf(result) });
    return this.finish(client, message.requestId, result);
  }

  /** Tells everyone else about a change, and returns the answer for the sender. */
  private finish(client: WebSocket, requestId: string, result: ReviewResult): ServerMessage {
    if (!result.ok) {
      return {
        type: 'ack',
        requestId,
        ok: false,
        code: result.code,
        message: result.message,
        current: result.current,
      };
    }
    if (result.event) {
      this.broadcast({ type: 'ticket', ticket: result.ticket }, client);
      this.broadcast({ type: 'audit', event: result.event }, client);
    }
    return { type: 'ack', requestId, ok: true, ticket: result.ticket, event: result.event };
  }

  private presence(): PresenceEntry[] {
    return [...this.sessions.values()]
      .filter((s): s is Session & { name: string } => s.name !== undefined)
      .map(({ id, name, ticketId, editing }) => ({ id, name, ticketId, editing }));
  }

  private broadcastPresence(except?: WebSocket): void {
    this.broadcast({ type: 'presence', presence: this.presence() }, except);
  }

  private broadcast(message: ServerMessage, except?: WebSocket): void {
    const payload = JSON.stringify(message);
    for (const [client, session] of this.sessions) {
      if (client === except || !session.name || client.readyState !== OPEN) continue;
      client.send(payload, (err) => {
        if (err) this.logger.warn(`send failed error=${err.name}`);
      });
    }
  }
}

type Parsed = { ok: true; message: ClientMessage } | { ok: false; message: string };

/** Parses one raw frame; the error text never echoes the frame (AC-X1). */
export function parseFrame(frame: unknown): Parsed {
  if (typeof frame !== 'string' || Buffer.byteLength(frame) > MAX_FRAME_BYTES) {
    return { ok: false, message: 'Message must be JSON text of at most 16 KiB.' };
  }
  let json: unknown;
  try {
    json = JSON.parse(frame);
  } catch {
    return { ok: false, message: 'Message is not valid JSON.' };
  }
  const result = clientMessageSchema.safeParse(json);
  if (!result.success)
    return { ok: false, message: 'Message has an unknown type or invalid fields.' };
  return { ok: true, message: result.data };
}
