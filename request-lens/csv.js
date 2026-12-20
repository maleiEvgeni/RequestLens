import {scanLoads} from './database.js';
import {revealUrl} from './copy-url.js';

const columns = [
  'load_id','load_time','page_url','page_query','page_status','requests','repeats',
  'kind','method','request_url','request_query','http_status','resource_type','initiator',
  'group_calls','call_number','start_ms','response_time','duration_ms'
];

function line(fields) {
  const cells = fields.map(value => {
    let text = String(value ?? '');
    // CSV quoting alone does not prevent spreadsheet formulas in query strings.
    if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  });
  return cells.join(',') + '\r\n';
}

function timestamp(ms) {
  if (ms == null) return '';
  const offset = -new Date(ms).getTimezoneOffset();
  const local = new Date(ms + offset * 60000).toISOString().slice(0, -1);
  const two = n => String(n).padStart(2, '0');
  return local + (offset < 0 ? '-' : '+') + two(Math.floor(Math.abs(offset)/60)) + ':' + two(Math.abs(offset)%60);
}

const query = url => new URL(url).search.slice(1);
const full = (visible, encrypted) => encrypted == null ? visible : revealUrl(visible, encrypted);

export async function pageCsv({row, copyUrl, groups, errors}) {
  const page = await full(row.page, copyUrl);
  const prefix = [row.id, timestamp(row.start), page, query(page), row.pageStatus, row.total, row.repeats];
  const lines = [];
  const emitted = new Set();
  for (const error of errors) {
    const url = await full(error.url, error.copyUrl);
    if (error.groupCalls) emitted.add(error.groupId + '/' + error.index);
    lines.push(line([...prefix, error.groupCalls ? 'duplicate_error' : 'error', error.method,
      url, query(url), error.status, error.type, error.initiator, error.groupCalls,
      error.groupCalls ? error.index + 1 : '', error.startMs, timestamp(error.at), error.ms]));
  }
  for (const group of groups) {
    const url = await full(group.url, group.copyUrl);
    for (let i = 0; i < group.count; i++) {
      if (emitted.has(group.groupId + '/' + i)) continue;
      const timing = group.timings?.[i];
      lines.push(line([...prefix, 'duplicate', group.method, url, query(url),
        group.statuses?.[i], group.type, group.initiator, group.count, i+1, group.times[i],
        timestamp(timing?.at), timing?.ms]));
    }
  }
  if (!lines.length) lines.push(line([...prefix, 'page', '', '', '', row.pageStatus, '', '', '', '', '',
    timestamp(row.pageTiming?.at), row.pageTiming?.ms]));
  return lines.join('');
}

export async function exportCsv(filters) {
  // Finish the read transaction before awaiting Web Crypto. No pagination or
  // extension message size limit, and incoming loads cannot shift the result.
  const pages = [];
  await scanLoads(filters, page => { pages.push(page); });
  if (!pages.length) return false;
  for (let i = 0; i < pages.length; i++) pages[i] = await pageCsv(pages[i]);
  const file = new Blob(['\uFEFF', line(columns), ...pages], {type:'text/csv;charset=utf-8'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'request-lens-' + timestamp(Date.now()).slice(0,19).replaceAll(':','-') + '.csv';
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  return true;
}
