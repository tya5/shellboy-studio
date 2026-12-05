import { Button } from '../../../web/designs/console/system/components/Button';
import { FactList } from '../../../web/designs/console/system/components/FactList';
import { SectionBody } from '../../../web/designs/console/system/components/Section';
import { storage as s } from './storage';
import './structure.css';

const copy = {
  en: { db: 'Database file', logical: 'Of which: logical usage', parts: ['History', 'Raw output', 'Index', 'Managed (in database)'], overhead: 'Container overhead', ruler: 'Logical usage thresholds', warning: 'Warning', limit: 'Limit', outside: 'Files outside the database', files: ['WAL', 'Logs', 'Attachments'], disk: 'Disk headroom', free: 'Free space', min: 'Minimum free space', actions: ['Raw-output retention', 'Open Analytics: Index', 'Storage settings'], internal: 'Includes internal indexes, pages and reusable space.', reusable: 'Of which: reusable database space', reclaimable: 'Reclaimable (at least)' },
  ja: { db: 'データベースファイル', logical: 'うち論理使用量', parts: ['履歴', '生出力', 'インデックス', '管理データ（DB 内）'], overhead: 'コンテナのオーバーヘッド', ruler: '論理使用量のしきい値', warning: '警告', limit: '上限', outside: 'データベース外のファイル', files: ['WAL', 'ログ', '添付ファイル'], disk: 'ディスクの空き容量', free: '空き容量', min: '最小空き容量', actions: ['生出力の保持設定', '分析の「インデックス」を開く', 'ストレージ設定'], internal: '内部インデックス、ページ、再利用可能な領域を含みます。', reusable: 'うちデータベースの再利用可能領域', reclaimable: '回収可能（下限）' },
};
const values = [s.logical_history_bytes, s.logical_raw_bytes, s.logical_index_bytes, s.logical_managed_bytes];
const fmt = (n: number) => n < 1e9 ? `${n / 1e6} MB` : `${(n / 1e9).toFixed(1)} GB`;
const dbAt = (n: number) => `${100 * n / s.db_bytes}%`;
const fills = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--fg)', 'url(#mock-302-overhead)'];
const segments = [...values, s.db_bytes - s.logical_live_bytes];

function ContainmentBar() {
  return <svg class="mock-302-chart" width="100%" aria-hidden="true">
    <defs>
      <pattern id="mock-302-overhead" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" fill="var(--inset)" />
        <rect width="4" height="8" fill="var(--muted)" />
      </pattern>
    </defs>
    {segments.map((n, i) => <rect key={i} x={dbAt(segments.slice(0, i).reduce((a, b) => a + b, 0))}
      width={dbAt(n)} height="100%" fill={fills[i]} />)}
  </svg>;
}

export function Structure({ lang }: { lang: keyof typeof copy }) {
  const t = copy[lang];
  const fact = (label: string, value: number) => ({ label, value: fmt(value), mono: true });
  const link = (title: string, href: string) => <Button href={href} variant="ghost">{title}</Button>;
  return <>
    <SectionBody>
      <div class="mock-302-file">
        <h4>{t.db} <span class="mono">{fmt(s.db_bytes)}</span></h4>
        <ContainmentBar />
        <div class="mock-302-logical caption" style={{ inlineSize: dbAt(s.logical_live_bytes) }}>{t.logical} <span class="mono">{fmt(s.logical_live_bytes)}</span></div>
      </div>
      <div class="mock-302-parts">
      <FactList missing="" facts={[
        ...values.map((n, i) => ({ ...fact(t.parts[i]!, n), note: i === 1 ? <>{t.reclaimable}: <span class="mono">{fmt(s.reclaimable_bytes)}</span>{' '}{link(t.actions[0]!, '#/settings/storage')}</> : i === 2 ? link(t.actions[1]!, '#/analytics/index') : undefined })),
        { ...fact(t.overhead, s.db_bytes - s.logical_live_bytes), note: <>{t.internal}<br />{t.reusable}: <span class="mono">{fmt(s.database_reusable_bytes)}</span></> },
      ]} />
      </div>
      <div class="mock-302-thresholds">
        <h4>{t.ruler}</h4>
        <div class="mock-302-scale caption muted">
          <span>{t.logical} <span class="mono">{fmt(s.logical_live_bytes)}</span></span>
          <span>{t.warning} <span class="mono">{fmt(s.warning_bytes)}</span></span>
          <span>{t.limit} <span class="mono">{fmt(s.limit_bytes)}</span></span>
          {link(t.actions[2]!, '#/settings/storage')}
        </div>
      </div>
    </SectionBody>
    <SectionBody>
      <h4>{t.outside}</h4>
      <FactList missing="" facts={[
        ...[s.wal_bytes, s.log_bytes, s.managed_bytes].map((n, i) => fact(t.files[i]!, n)),
      ]} />
    </SectionBody>
    <SectionBody>
      <h4 id="mock-302-disk-headroom">{t.disk}</h4>
      <FactList missing="" facts={[fact(t.free, s.filesystem_free_bytes), fact(t.min, s.disk_free_min_bytes)]} />
    </SectionBody>
  </>;
}
