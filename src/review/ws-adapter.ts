import type { INestApplicationContext } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import { FRAME_EVENT } from './review.gateway';
import { MAX_FRAME_BYTES } from './review.types';

/**
 * The `ws` adapter for the review gateway. Nest's default parser drops any frame that is not
 * `{event, data}` JSON without a word. This one hands every frame to the gateway as a raw string
 * (event `frame`), so the gateway can validate it and answer with an `error` (AC-X1).
 */
export function createReviewWsAdapter(app: INestApplicationContext): WsAdapter {
  return new WsAdapter(app, {
    maxPayload: MAX_FRAME_BYTES,
    messageParser: (data) => ({ event: FRAME_EVENT, data: data.toString() }),
  });
}
