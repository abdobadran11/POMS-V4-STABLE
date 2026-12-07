import { lazy, Suspense, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { Skeleton } from '../../ui';

// Each chart is its own lazy entry onto the same on-demand module (charts.tsx): the browser fetches the chart library once, when the first chart is drawn.
type Charts = typeof import('./charts');
const pick = <K extends keyof Charts>(name: K) => lazy(() => import('./charts').then((m) => ({ default: m[name] as unknown as ComponentType<ComponentProps<Charts[K]>> })));
export const LazyTypeBarChart = pick('TypeBarChart');
export const LazyPerformanceBarChart = pick('PerformanceBarChart');
export const LazyMonthlyLineChart = pick('MonthlyLineChart');
export const LazyCompletionPieChart = pick('CompletionPieChart');
export const LazyTrendLineChart = pick('TrendLineChart');
export const LazyStatusPieChart = pick('StatusPieChart');
export const LazyMinistriesBarChart = pick('MinistriesBarChart');

/** Same box as the finished chart (the parent already fixes its height), so nothing jumps when the chart arrives. */
export function ChartSlot({ children }: { children: ReactNode }) {
  return <Suspense fallback={<Skeleton className="size-full" />}>{children}</Suspense>;
}
