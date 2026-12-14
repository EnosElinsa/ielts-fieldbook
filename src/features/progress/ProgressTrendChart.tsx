import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const BAND_TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
// Point labels are "3 Oct, 17:00"; the axis shows only the day.
const shortChartDate = (value: unknown) => String(value || '').split(',')[0];

export type ProgressTrendChartProps = {
  ariaLabel: string;
  chartData: Record<string, string | number | boolean | undefined>[];
  hasTarget: boolean;
  target: number;
  task: string;
  showCriteria?: boolean;
  scoreGroups: string[];
  scoreGroupLabels: Record<string, string>;
  groupColors: readonly string[];
  keys: readonly string[];
  keyLabels: Record<string, string>;
  colors: Record<string, string>;
};

export function ProgressTrendChart({
  ariaLabel,
  chartData,
  hasTarget,
  target,
  task,
  showCriteria = false,
  scoreGroups,
  scoreGroupLabels,
  groupColors,
  keys,
  keyLabels,
  colors,
}: ProgressTrendChartProps) {
  return (
    <div className="progress-chart" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 18, right: 18, bottom: 8, left: -18 }}>
          <CartesianGrid stroke="var(--rule)" vertical={false} />
          <XAxis
            dataKey="label"
            tickFormatter={shortChartDate}
            tickLine={false}
            axisLine={false}
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
          />
          <YAxis
            domain={[0, 9]}
            ticks={BAND_TICKS}
            interval={0}
            tickLine={false}
            axisLine={false}
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
          />
          <Tooltip
            contentStyle={{ background: 'var(--sheet)', border: '1px solid var(--rule)', borderRadius: 6, color: 'var(--ink)' }}
            labelFormatter={(value, payload) => {
              const entry = payload?.[0]?.payload as { attempt?: number; label?: string } | undefined;
              return entry ? `Attempt ${entry.attempt} · ${entry.label}` : String(value ?? '');
            }}
          />
          {hasTarget ? <ReferenceLine y={target} stroke="var(--muted)" strokeDasharray="4 4" /> : null}
          {task === 'all' ? (
            scoreGroups.map((group, index) => (
              <Line
                key={group}
                type="linear"
                dataKey={`group${group}`}
                name={`${scoreGroupLabels[group] || group} overall`}
                stroke={groupColors[index % groupColors.length]}
                strokeWidth={3}
                dot={{ r: 4, fill: 'var(--sheet)', strokeWidth: 2 }}
                activeDot={{ r: 6, fill: 'var(--sheet)', strokeWidth: 2 }}
                connectNulls
                isAnimationActive={false}
              />
            ))
          ) : (
            <Line
              type="linear"
              dataKey="overall"
              name="Overall"
              stroke="var(--blue)"
              strokeWidth={3}
              dot={{ r: 4, fill: 'var(--sheet)', strokeWidth: 2 }}
              activeDot={{ r: 6, fill: 'var(--sheet)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          )}
          {task !== 'all' || showCriteria
            ? keys.map(key => (
                <Line
                  key={key}
                  type="linear"
                  dataKey={key}
                  name={keyLabels[key] || key}
                  stroke={colors[key]}
                  strokeWidth={1.5}
                  strokeDasharray={task === 'all' ? '4 3' : undefined}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))
            : null}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
