import { readFileSync } from 'node:fs';

type Metric = 'lines' | 'statements' | 'functions' | 'branches';
interface Counts { readonly covered: number; readonly total: number }

function counts(value: unknown): value is Counts {
  return typeof value === 'object' && value !== null && 'covered' in value && 'total' in value
    && typeof value.total === 'number' && Number.isSafeInteger(value.total) && value.total > 0
    && typeof value.covered === 'number' && Number.isSafeInteger(value.covered)
    && value.covered >= 0 && value.covered <= value.total;
}

function check(metric: Metric, summary: unknown): void {
  if (typeof summary !== 'object' || !summary) throw new Error('Missing coverage summary');
  const value: unknown = Reflect.get(summary, metric);
  if (!counts(value)) throw new Error('Missing coverage counts for ' + metric);
  console.log(metric, value.covered + '/' + value.total);
  if (value.covered * 100 <= value.total * 95) {
    console.error(metric, 'coverage must exceed 95%');
    process.exitCode = 1;
  }
}

const report: unknown = JSON.parse(readFileSync('coverage/coverage-summary.json', 'utf8'));
if (!report || typeof report !== 'object' || !('total' in report)) throw new Error('Missing coverage totals');
for (const key of ['lines', 'statements', 'functions', 'branches'] as const) check(key, report.total);
