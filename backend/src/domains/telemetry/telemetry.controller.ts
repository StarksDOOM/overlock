import { Controller, Get, Query, Route, Tags } from "tsoa";
import { AnomalyRecord, anomalyService } from "./anomaly.service";

interface TelemetrySummary {
  total_anomalies: number;
  by_kind: Record<string, number>;
  uptime_seconds: number;
  timestamp: string;
}

@Route("v1/telemetry")
@Tags("Telemetry")
export class TelemetryController extends Controller {
  @Get("anomalies")
  public async getAnomalies(@Query() limit?: number): Promise<AnomalyRecord[]> {
    return anomalyService.list(limit);
  }

  @Get("summary")
  public async getSummary(): Promise<TelemetrySummary> {
    const stats = anomalyService.summary();
    return {
      total_anomalies: stats.total,
      by_kind: stats.by_kind,
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
