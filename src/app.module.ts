import { Module } from '@nestjs/common';
import { ObservabilityModule } from './observability/observability.module';
import { ReviewModule } from './review/review.module';
import { TriageModule } from './triage/triage.module';

@Module({ imports: [ObservabilityModule, TriageModule, ReviewModule] })
export class AppModule {}
