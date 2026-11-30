import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { ticketSchema, type StreamEvent, type Ticket, type TriageResponse } from '../contracts';
import { ErrorDto, TicketDto, TriageResponseDto } from './triage.dto';
import { TriageService } from './triage.service';
import { ZodValidationPipe } from './zod-validation.pipe';

@ApiTags('triage')
@Controller('triage')
export class TriageController {
  constructor(private readonly service: TriageService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Classify a support ticket and draft a reply' })
  @ApiBody({ type: TicketDto })
  @ApiOkResponse({ type: TriageResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid ticket', type: ErrorDto })
  @ApiBadGatewayResponse({
    description: 'The model failed or returned invalid output',
    type: ErrorDto,
  })
  triage(@Body(new ZodValidationPipe(ticketSchema)) ticket: Ticket): Promise<TriageResponse> {
    return this.service.triage(ticket);
  }

  @Post('stream')
  @ApiOperation({
    summary: 'Stream a draft reply for a ticket (Server-Sent Events)',
    description:
      'Events: `meta` (provider, model, route_reason, sources, retrieval), `token` ({text}), then `done` ({text, latency_ms, first_token_ms}) or `error` ({message}). Closing the connection stops the model.',
  })
  @ApiBody({ type: TicketDto })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'An event stream' })
  @ApiBadRequestResponse({ description: 'Invalid ticket', type: ErrorDto })
  async stream(
    @Body(new ZodValidationPipe(ticketSchema)) ticket: Ticket,
    @Res() res: Response,
  ): Promise<void> {
    const abort = new AbortController();
    // "close" also fires after a normal end; only an unfinished response means the client left.
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    res.status(200).set({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
    await this.service.stream(ticket, abort.signal, (event) => {
      if (!res.writableEnded) res.write(formatSse(event));
    });
    res.end();
  }
}

/** One Server-Sent Event; the data is one JSON line, so newlines in text are escaped. */
export function formatSse(event: StreamEvent): string {
  return `event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
}
