import { Module } from '@nestjs/common';
import { ReviewController } from './review.controller';
import { ReviewGateway } from './review.gateway';
import {
  AUDIT_REPOSITORY,
  InMemoryAuditRepository,
  InMemoryReviewRepository,
  REVIEW_REPOSITORY,
} from './review.repository';
import { ReviewService } from './review.service';

@Module({
  controllers: [ReviewController],
  providers: [
    ReviewService,
    ReviewGateway,
    { provide: REVIEW_REPOSITORY, useFactory: () => new InMemoryReviewRepository() },
    { provide: AUDIT_REPOSITORY, useFactory: () => new InMemoryAuditRepository() },
  ],
})
export class ReviewModule {}
