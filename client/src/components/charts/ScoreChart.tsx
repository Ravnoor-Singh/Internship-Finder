import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/**
 * Match-score distribution. Kept in its own module and loaded lazily, so the
 * charting library is only downloaded when a chart is actually shown.
 */
export default function ScoreChart({ buckets }: { buckets: { label: string; count: number }[] }) {
  const data = [...buckets].reverse();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -24 }} barCategoryGap={8}>
        <CartesianGrid vertical={false} stroke="#f4f4f5" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#71717a' }} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#a1a1aa' }} />
        <Tooltip cursor={{ fill: '#f4f4f5' }} contentStyle={{ borderRadius: 8, border: '1px solid #e4e4e7', fontSize: 12 }} formatter={(v) => [v, 'Listings']} labelFormatter={(l) => `Score ${l}%`} />
        <Bar dataKey="count" fill="#6366f1" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches} />
      </BarChart>
    </ResponsiveContainer>
  );
}
