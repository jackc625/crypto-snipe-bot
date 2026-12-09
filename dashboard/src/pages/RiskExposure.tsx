import { useState } from 'react';
import { PnLChart } from '../components/PnLChart';
import { ExposureDonut } from '../components/ExposureDonut';
import { RiskGauge } from '../components/RiskGauge';
import { useApi } from '../hooks/useApi';
import type { RiskExposure as RiskExposureType, RiskLimits, PnLSeriesResponse } from '../types/api';

export function RiskExposure() {
  const [pnlRange, setPnlRange] = useState('7d');

  const { data: pnlData, loading: pnlLoading } = useApi<PnLSeriesResponse>(`/api/risk/pnl?range=${pnlRange}`);
  const { data: exposureData } = useApi<RiskExposureType>('/api/risk/exposure');
  const { data: limitsData } = useApi<RiskLimits>('/api/risk/limits');
  const pnlSeries = Object.entries(pnlData?.seriesByCurrency ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return (
    <div>
      <h1 className="mb-6 text-xl leading-[1.2] font-bold">Risk & Exposure</h1>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* P&L Chart - spans 2 columns on large screens. Plan 24-28 (AUD-API-033, D-21): one chart per native
            currency; ETH and BNB events are never added into one line. */}
        <div className="space-y-6 lg:col-span-2">
          {pnlSeries.length === 0 ? (
            <PnLChart dataPoints={[]} range={pnlRange} onRangeChange={setPnlRange} loading={pnlLoading} />
          ) : (
            pnlSeries.map(([currency, points]) => (
              <PnLChart
                key={currency}
                title={`Cumulative P&L (${currency})`}
                dataPoints={points}
                range={pnlRange}
                onRangeChange={setPnlRange}
                loading={pnlLoading}
              />
            ))
          )}
        </div>

        {/* Right column: donut + gauges */}
        <div className="space-y-6">
          {/* Exposure Donut */}
          {exposureData && <ExposureDonut exposure={exposureData} />}

          {/* Risk Gauges */}
          {limitsData && (
            <div className="rounded-lg border border-border bg-surface-light p-4">
              <h3 className="mb-4 text-xl leading-[1.2] font-bold">Risk Limits</h3>
              <RiskGauge label="Position Limit" used={limitsData.positionLimit.used} max={limitsData.positionLimit.max} />
              {/* Plan 24-09 Task 12 (AUD-API-017, D-21): one daily-loss gauge per enabled chain, its loss
                  as a percentage of that chain's own breaker threshold; amber from 75%, red from 100%. */}
              {Object.entries(limitsData.dailyLoss.byChain).map(([chain, d]) => (
                <RiskGauge
                  key={chain}
                  label={`${chain} daily loss: ${d.pct}% of breaker`}
                  used={d.pct}
                  max={100}
                  warnAt={75}
                  alertAt={100}
                  format={(used) => `${used}%`}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
