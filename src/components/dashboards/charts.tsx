// The ONLY dashboard module that imports the chart library (recharts ≈ 450 kB). It is loaded on demand through charts.lazy.tsx, so the numbers and tables of a dashboard
// appear first and the charts follow. Animations are off: they cost a lot of main-thread time on modest office PCs and add nothing to reading the data.
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Row = Record<string, string | number>;
const grid = <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />;

export function TypeBarChart({ data }: { data: Row[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>{grid}<XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip />
        <Bar dataKey="count" name="عدد الطلبات" fill="#0F2C59" radius={[6, 6, 0, 0]} isAnimationActive={false} /></BarChart>
    </ResponsiveContainer>
  );
}

export function PerformanceBarChart({ data }: { data: Row[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>{grid}<XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip />
        <Bar dataKey="completed" name="مكتمل" fill="#047857" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        <Bar dataKey="open" name="مفتوح" fill="#C5A253" radius={[4, 4, 0, 0]} isAnimationActive={false} /></BarChart>
    </ResponsiveContainer>
  );
}

export function MonthlyLineChart({ data }: { data: Row[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}>{grid}<XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip />
        <Line type="monotone" dataKey="total" name="إجمالي الطلبات" stroke="#0F2C59" strokeWidth={2} isAnimationActive={false} />
        <Line type="monotone" dataKey="completed" name="المكتملة" stroke="#C5A253" strokeWidth={2} isAnimationActive={false} /></LineChart>
    </ResponsiveContainer>
  );
}

export function CompletionPieChart({ data, colors }: { data: { name: string; value: number }[]; colors: string[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label isAnimationActive={false}>{data.map((_, i) => <Cell key={i} fill={colors[i]} />)}</Pie>
        <Tooltip />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function TrendLineChart({ data }: { data: Row[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="label" tick={{ fontSize: 10 }} interval={4} /><YAxis allowDecimals={false} tick={{ fontSize: 10 }} width={28} /><Tooltip />
        <Legend formatter={(v) => (v === 'created' ? 'مسجلة' : 'منجزة')} />
        <Line type="monotone" dataKey="created" stroke="#0F2C59" strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="completed" stroke="#128C7E" strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart>
    </ResponsiveContainer>
  );
}

export function StatusPieChart({ data, colors, onSlice }: { data: { key: string; value: number }[]; colors: string[]; onSlice: (key: string) => void }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="key" innerRadius={40} outerRadius={70} isAnimationActive={false} onClick={(d) => onSlice(String((d as { key: string }).key))}>
          {data.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} className="cursor-pointer" />)}
        </Pie>
        <Tooltip />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function MinistriesBarChart({ data }: { data: Row[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ left: 10 }}>
        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 10 }} orientation="right" /><Tooltip />
        <Legend formatter={(v) => (v === 'requests' ? 'الطلبات' : v === 'completed' ? 'أُنجزت' : 'بانتظار الرد')} />
        <Bar dataKey="requests" fill="#0F2C59" isAnimationActive={false} /><Bar dataKey="completed" fill="#128C7E" isAnimationActive={false} /><Bar dataKey="waiting" fill="#C5A253" isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}
