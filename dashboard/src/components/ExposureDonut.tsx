import { Doughnut } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  ArcElement,
  Tooltip,
  Legend,
  type Plugin,
} from 'chart.js';
import { formatEth } from '../utils/formatters';
import { exposureCenterLines } from '../lib/currencyFigures';

ChartJS.register(ArcElement, Tooltip, Legend);

interface ExposureDonutProps {
  exposure: { byChain: Record<string, number>; byCurrency: Record<string, number> };
}

const chainColors: Record<string, string> = {
  eth: '#627eea',
  bsc: '#f0b90b',
  base: '#0052ff',
  arb: '#28a0f0',
};

const chainLabels: Record<string, string> = {
  eth: 'Ethereum',
  bsc: 'BSC',
  base: 'Base',
  arb: 'Arbitrum',
};

// Plugin to render center text. Plan 24-28 Task 3 (AUD-API-027, D-21): one line per native currency (the
// exposure's byCurrency), never the chains' amounts added (ETH plus BNB); read from the plugin's options.
const centerTextPlugin: Plugin<'doughnut'> = {
  id: 'centerText',
  afterDraw(chart, _args, options) {
    const { ctx, width, height } = chart;
    const meta = chart.getDatasetMeta(0);
    if (!meta || !meta.data.length) return;
    const lines = ((options as { lines?: string[] } | undefined)?.lines) ?? [];

    ctx.save();

    // Label
    ctx.font = '400 12px Inter, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Total Exposure', width / 2, height / 2 - 10);

    // Values, one line per currency
    ctx.font = lines.length > 1 ? '700 14px Inter, sans-serif' : '700 20px Inter, sans-serif';
    ctx.fillStyle = '#f1f5f9';
    const step = lines.length > 1 ? 16 : 22;
    lines.forEach((line, i) => ctx.fillText(line, width / 2, height / 2 + 12 + i * step));

    ctx.restore();
  },
};

export function ExposureDonut({ exposure }: ExposureDonutProps) {
  const chains = Object.keys(exposure.byChain);
  const values = chains.map((c) => exposure.byChain[c]);
  const colors = chains.map((c) => chainColors[c.toLowerCase()] || '#64748b');
  const labels = chains.map((c) => chainLabels[c.toLowerCase()] || c.toUpperCase());

  const data = {
    labels,
    datasets: [
      {
        data: values,
        backgroundColor: colors,
        borderWidth: 0,
        hoverOffset: 4,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '65%',
    plugins: {
      centerText: { lines: exposureCenterLines(exposure.byCurrency) },
      legend: {
        position: 'bottom' as const,
        labels: {
          color: '#94a3b8',
          font: { family: 'Inter, sans-serif', size: 12 },
          padding: 16,
        },
      },
      tooltip: {
        callbacks: {
          label: (context: { label: string; parsed: number }) => {
            return `${context.label}: ${formatEth(context.parsed)}`;
          },
        },
      },
    },
  };

  return (
    <div className="bg-surface-light rounded-lg border border-border p-4">
      <h3 className="text-xl font-bold leading-[1.2] mb-4">Exposure by Chain</h3>
      <div className="h-[250px]">
        {chains.length > 0 ? (
          <Doughnut data={data} options={options} plugins={[centerTextPlugin]} />
        ) : (
          <div className="flex items-center justify-center h-full">
            <p className="text-text-muted text-sm">No exposure data available</p>
          </div>
        )}
      </div>
    </div>
  );
}
