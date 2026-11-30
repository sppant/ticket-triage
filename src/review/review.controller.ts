import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ReviewService } from './review.service';
import type { AuditEvent, ReviewTicket } from './review.types';

const auditQuerySchema = z.object({
  ticketId: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

@ApiTags('review')
@Controller()
export class ReviewController {
  constructor(private readonly review: ReviewService) {}

  @Get('review/tickets')
  @ApiOperation({
    summary: 'The review queue: triaged tickets with their draft, status and version',
  })
  @ApiOkResponse({ description: 'All tickets in the queue' })
  async tickets(): Promise<{ tickets: ReviewTicket[] }> {
    return { tickets: await this.review.listTickets() };
  }

  @Get('audit')
  @ApiOperation({ summary: 'Audit log of human decisions (edit, approve, reject), newest first' })
  @ApiQuery({ name: 'ticketId', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1-500, default 200' })
  @ApiOkResponse({ description: 'The audit events' })
  async audit(@Query() query: Record<string, unknown>): Promise<{ events: AuditEvent[] }> {
    const parsed = auditQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException('ticketId or limit is invalid');
    return { events: await this.review.listAudit(parsed.data) };
  }
}
