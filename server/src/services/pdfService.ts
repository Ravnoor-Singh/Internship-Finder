import fs from 'node:fs';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

/**
 * Builds the internship report PDF on the server with PDFKit.
 * Layout: cover page with preferences and totals, then one card per job.
 * Cards are measured before drawing so they never split awkwardly or overlap.
 */

const require = createRequire(import.meta.url);

function fontPath(weight: number): string | null {
  try {
    return require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff`);
  } catch {
    return null;
  }
}

const C = {
  ink: '#0f172a',
  body: '#334155',
  muted: '#64748b',
  faint: '#94a3b8',
  line: '#e2e8f0',
  panel: '#f8fafc',
  brand: '#4f46e5',
  brandDark: '#312e81',
  brandSoft: '#eef2ff',
  green: '#047857',
  greenSoft: '#ecfdf5',
  amber: '#b45309',
  amberSoft: '#fffbeb',
  red: '#b91c1c',
  link: '#2563eb',
};

export interface ReportJob {
  title: string;
  company: string;
  score: number;
  stipendText: string;
  currency: string;
  location: string;
  workMode: string;
  duration: string;
  requiredSkills: string[];
  matchingSkills: string[];
  missingSkills: string[];
  reasons: string[];
  issues: string[];
  summary: string;
  experience: string;
  sources: { name: string; url?: string }[];
  postedAt?: Date | null;
  deadline?: Date | null;
  applyUrl: string;
  verification: { status: string; lastCheckedAt?: Date | null };
}

export interface ReportInput {
  candidateName: string;
  generatedAt: Date;
  roles: string[];
  stipendRange: string;
  workModes: string[];
  locations: string[];
  filtersDescription: string[];
  jobs: ReportJob[];
}

/** Keep only characters the embedded font can draw. */
function clean(s: string | undefined | null): string {
  return (s ?? '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\u0009\u000A -ɏ‐-‧‰-⁞€]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const dateFmt = (d?: Date | null) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Not stated';

const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  possibly_expired: 'Possibly expired',
  expired: 'Expired',
  unverified: 'Unverified',
};

const MODE_LABEL: Record<string, string> = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: 'Not stated', wfh: 'Work from home', flexible: 'Flexible' };

function scoreColor(score: number) {
  if (score >= 75) return { fg: C.green, bg: C.greenSoft };
  if (score >= 50) return { fg: C.brand, bg: C.brandSoft };
  return { fg: C.amber, bg: C.amberSoft };
}

export function buildReportPdf(input: ReportInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 56, bottom: 64, left: 50, right: 50 },
      bufferPages: true,
      info: {
        Title: `Internship Report ${input.generatedAt.toISOString().slice(0, 10)}`,
        Author: 'Internship Finder',
        Subject: 'Matched internship opportunities',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Fonts
    const fonts = { regular: 'Helvetica', medium: 'Helvetica', semibold: 'Helvetica-Bold', bold: 'Helvetica-Bold' };
    const f400 = fontPath(400);
    const f500 = fontPath(500);
    const f600 = fontPath(600);
    const f700 = fontPath(700);
    if (f400 && f500 && f600 && f700 && [f400, f500, f600, f700].every((p) => fs.existsSync(p))) {
      doc.registerFont('Inter', f400);
      doc.registerFont('Inter-Medium', f500);
      doc.registerFont('Inter-SemiBold', f600);
      doc.registerFont('Inter-Bold', f700);
      Object.assign(fonts, { regular: 'Inter', medium: 'Inter-Medium', semibold: 'Inter-SemiBold', bold: 'Inter-Bold' });
    }

    const W = doc.page.width;
    const left = doc.page.margins.left;
    const contentW = W - left - doc.page.margins.right;
    const bottomLimit = () => doc.page.height - doc.page.margins.bottom;

    /* ---------------- Cover page ---------------- */
    doc.rect(0, 0, W, 250).fill(C.brandDark);
    doc.rect(0, 250, W, 4).fill(C.brand);
    doc.fillColor('#c7d2fe').font(fonts.semibold).fontSize(10).text('INTERNSHIP FINDER', left, 60, { characterSpacing: 2 });
    doc.fillColor('#ffffff').font(fonts.bold).fontSize(30).text('Internship Report', left, 84);
    doc.fillColor('#e0e7ff').font(fonts.regular).fontSize(12)
      .text(`Prepared for ${clean(input.candidateName)}`, left, 128)
      .text(`Generated on ${input.generatedAt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`, left, 146);

    // Stat cards
    const jobs = input.jobs;
    const avg = jobs.length ? Math.round(jobs.reduce((a, j) => a + j.score, 0) / jobs.length) : 0;
    const remoteCount = jobs.filter((j) => j.workMode === 'remote').length;
    const sourceCount = new Set(jobs.flatMap((j) => j.sources.map((s) => s.name.split(' · ')[0]))).size;
    const stats = [
      { label: 'Internships', value: String(jobs.length) },
      { label: 'Average match', value: `${avg}%` },
      { label: 'Remote roles', value: String(remoteCount) },
      { label: 'Sources', value: String(sourceCount) },
    ];
    const gap = 12;
    const cardW = (contentW - gap * 3) / 4;
    stats.forEach((s, i) => {
      const x = left + i * (cardW + gap);
      doc.roundedRect(x, 186, cardW, 50, 8).fill('#3730a3');
      doc.fillColor('#ffffff').font(fonts.bold).fontSize(18).text(s.value, x + 12, 194, { width: cardW - 24 });
      doc.fillColor('#c7d2fe').font(fonts.medium).fontSize(8.5).text(s.label.toUpperCase(), x + 12, 218, { width: cardW - 24, characterSpacing: 0.5 });
    });

    // Preference summary
    let y = 290;
    doc.fillColor(C.ink).font(fonts.semibold).fontSize(14).text('Your search preferences', left, y);
    y += 26;
    const prefRows: [string, string][] = [
      ['Preferred roles', input.roles.length ? input.roles.join(', ') : 'Not set'],
      ['Stipend range', input.stipendRange],
      ['Work mode', input.workModes.length ? input.workModes.map((m) => MODE_LABEL[m] ?? m).join(', ') : 'Any'],
      ['Preferred locations', input.locations.length ? input.locations.join(', ') : 'Any'],
      ['Total internships in this report', String(jobs.length)],
    ];
    if (input.filtersDescription.length) prefRows.push(['Report filters', input.filtersDescription.join(' · ')]);
    for (const [k, v] of prefRows) {
      const h = Math.max(doc.font(fonts.regular).fontSize(10.5).heightOfString(clean(v), { width: contentW - 170 }), 14);
      doc.fillColor(C.muted).font(fonts.medium).fontSize(9.5).text(k.toUpperCase(), left, y + 1, { width: 160, characterSpacing: 0.3 });
      doc.fillColor(C.ink).font(fonts.regular).fontSize(10.5).text(clean(v), left + 170, y, { width: contentW - 170 });
      y += h + 12;
      doc.moveTo(left, y - 6).lineTo(left + contentW, y - 6).lineWidth(0.5).strokeColor(C.line).stroke();
    }

    // How to read
    y += 10;
    doc.roundedRect(left, y, contentW, 88, 8).fill(C.panel);
    doc.fillColor(C.ink).font(fonts.semibold).fontSize(10.5).text('How to read this report', left + 16, y + 14);
    doc.fillColor(C.body).font(fonts.regular).fontSize(9.5).text(
      'Each internship shows a match score from 0 to 100% based on your CV skills, preferred roles, stipend, work mode, location and experience. ' +
        'The score is an estimate to help you prioritise; it does not guarantee selection. Every listing links to its original application page. ' +
        'Link status shows when we last checked the page; always confirm details on the employer\'s site before applying.',
      left + 16,
      y + 32,
      { width: contentW - 32, lineGap: 2 },
    );

    if (!jobs.length) {
      doc.fillColor(C.muted).font(fonts.regular).fontSize(11).text('No internships matched the selected report filters.', left, y + 120);
    }

    /* ---------------- Listing pages ---------------- */
    const pad = 16;
    const inner = contentW - pad * 2;

    const chipsHeight = (items: string[], width: number) => {
      if (!items.length) return 14;
      doc.font(fonts.medium).fontSize(8.5);
      let x = 0;
      let rows = 1;
      for (const it of items) {
        const w = doc.widthOfString(clean(it)) + 14;
        if (x + w > width) {
          rows++;
          x = 0;
        }
        x += w + 5;
      }
      return rows * 19;
    };

    const drawChips = (items: string[], x0: number, y0: number, width: number, fg: string, bg: string, empty: string) => {
      doc.font(fonts.medium).fontSize(8.5);
      if (!items.length) {
        doc.fillColor(C.faint).font(fonts.regular).fontSize(9).text(empty, x0, y0 + 1);
        return 14;
      }
      let x = x0;
      let yy = y0;
      for (const raw of items) {
        const it = clean(raw);
        const w = doc.widthOfString(it) + 14;
        if (x + w > x0 + width) {
          x = x0;
          yy += 19;
        }
        doc.roundedRect(x, yy, w, 15, 7.5).fill(bg);
        doc.fillColor(fg).font(fonts.medium).fontSize(8.5).text(it, x + 7, yy + 3.5, { lineBreak: false });
        x += w + 5;
      }
      return yy - y0 + 19;
    };

    const metaPairs = (j: ReportJob): [string, string][] => [
      ['Stipend', clean(j.stipendText)],
      ['Currency', j.currency || 'Not stated'],
      ['Location', clean(j.location) || 'Not stated'],
      ['Work mode', MODE_LABEL[j.workMode] ?? j.workMode],
      ['Duration', clean(j.duration) || 'Not stated'],
      ['Experience', clean(j.experience) || 'Not stated'],
      ['Posted', dateFmt(j.postedAt)],
      ['Deadline', dateFmt(j.deadline)],
      ['Source', clean(j.sources.map((s) => s.name).join(', '))],
      ['Link status', `${STATUS_LABEL[j.verification.status] ?? 'Unverified'}${j.verification.lastCheckedAt ? ` · checked ${dateFmt(j.verification.lastCheckedAt)}` : ' · not yet checked'}`],
    ];

    const colW = (inner - 16) / 2;
    const metaHeight = (pairs: [string, string][]) => {
      let h = 0;
      for (let i = 0; i < pairs.length; i += 2) {
        const a = doc.font(fonts.regular).fontSize(9.5).heightOfString(pairs[i][1], { width: colW });
        const b = pairs[i + 1] ? doc.font(fonts.regular).fontSize(9.5).heightOfString(pairs[i + 1][1], { width: colW }) : 0;
        h += 12 + Math.max(a, b) + 8;
      }
      return h;
    };

    const measure = (j: ReportJob) => {
      let h = pad + 8;
      h += doc.font(fonts.semibold).fontSize(13).heightOfString(clean(j.title), { width: inner - 90 }) + 2;
      h += 16; // company line
      h += 12;
      h += metaHeight(metaPairs(j));
      h += 14 + chipsHeight(j.requiredSkills, inner) + 6;
      h += 14 + chipsHeight(j.matchingSkills, inner) + 6;
      h += 14 + chipsHeight(j.missingSkills, inner) + 6;
      if (j.reasons.length) h += 16 + j.reasons.slice(0, 4).reduce((a, r) => a + doc.font(fonts.regular).fontSize(9.5).heightOfString(`• ${clean(r)}`, { width: inner }) + 2, 0);
      if (j.issues.length) h += 16 + j.issues.slice(0, 3).reduce((a, r) => a + doc.font(fonts.regular).fontSize(9.5).heightOfString(`• ${clean(r)}`, { width: inner }) + 2, 0);
      if (j.summary) h += 16 + doc.font(fonts.regular).fontSize(9.5).heightOfString(clean(j.summary), { width: inner, lineGap: 1.5 }) + 4;
      h += 16 + doc.font(fonts.regular).fontSize(9).heightOfString(j.applyUrl, { width: inner - 90 }) + 8;
      h += pad;
      return h;
    };

    const label = (t: string, x: number, yy: number) =>
      doc.fillColor(C.muted).font(fonts.semibold).fontSize(8).text(t.toUpperCase(), x, yy, { characterSpacing: 0.4 });

    if (jobs.length) {
      doc.addPage();
      doc.fillColor(C.ink).font(fonts.bold).fontSize(18).text('Matched internships', left, doc.page.margins.top);
      doc.fillColor(C.muted).font(fonts.regular).fontSize(10).text(`${jobs.length} opportunities, highest match first.`, left, doc.page.margins.top + 26);
      doc.y = doc.page.margins.top + 52;
    }

    jobs.forEach((j, idx) => {
      // Trim the summary if a single card would be taller than a page.
      let job = j;
      const maxH = bottomLimit() - doc.page.margins.top;
      while (measure(job) > maxH && job.summary.length > 120) job = { ...job, summary: `${job.summary.slice(0, Math.floor(job.summary.length * 0.7)).replace(/\s+\S*$/, '')} …` };
      const h = Math.min(measure(job), maxH);
      if (doc.y + h > bottomLimit()) {
        doc.addPage();
        doc.y = doc.page.margins.top;
      }
      const top = doc.y;
      const x0 = left + pad;
      doc.roundedRect(left, top, contentW, h, 10).lineWidth(0.8).strokeColor(C.line).stroke();
      const sc = scoreColor(job.score);
      doc.rect(left, top + 10, 3, h - 20).fill(sc.fg);

      // Header
      let yy = top + pad;
      doc.fillColor(C.faint).font(fonts.medium).fontSize(8).text(`#${idx + 1}`, x0, yy - 2);
      doc.fillColor(C.ink).font(fonts.semibold).fontSize(13).text(clean(job.title), x0, yy + 8, { width: inner - 90 });
      yy = doc.y + 2;
      doc.fillColor(C.body).font(fonts.medium).fontSize(10.5).text(clean(job.company), x0, yy, { width: inner - 90 });
      // Score pill
      const pillW = 78;
      doc.roundedRect(left + contentW - pad - pillW, top + pad, pillW, 34, 8).fill(sc.bg);
      doc.fillColor(sc.fg).font(fonts.bold).fontSize(15).text(`${job.score}%`, left + contentW - pad - pillW, top + pad + 4, { width: pillW, align: 'center' });
      doc.fillColor(sc.fg).font(fonts.medium).fontSize(7.5).text('MATCH', left + contentW - pad - pillW, top + pad + 22, { width: pillW, align: 'center', characterSpacing: 0.8 });
      yy += 16 + 12;

      // Meta grid
      const pairs = metaPairs(job);
      for (let i = 0; i < pairs.length; i += 2) {
        const rowStart = yy;
        let rowH = 0;
        for (let k = 0; k < 2; k++) {
          const p = pairs[i + k];
          if (!p) continue;
          const cx = x0 + k * (colW + 16);
          label(p[0], cx, rowStart);
          const valueColor = p[0] === 'Link status' && job.verification.status === 'expired' ? C.red : C.ink;
          doc.fillColor(valueColor).font(fonts.regular).fontSize(9.5).text(p[1], cx, rowStart + 12, { width: colW });
          rowH = Math.max(rowH, doc.y - rowStart);
        }
        yy = rowStart + rowH + 8;
      }

      // Skills
      const chipSection = (title: string, items: string[], fg: string, bg: string, empty: string) => {
        label(title, x0, yy);
        yy += 14 + drawChips(items, x0, yy + 14, inner, fg, bg, empty) + 6;
      };
      chipSection('Required skills', job.requiredSkills, C.body, '#f1f5f9', 'No specific skills listed');
      chipSection('Matching skills', job.matchingSkills, C.green, C.greenSoft, 'None found in your CV');
      chipSection('Missing skills', job.missingSkills, C.amber, C.amberSoft, 'None');

      if (job.reasons.length) {
        label('Why it matches', x0, yy);
        yy += 16;
        for (const r of job.reasons.slice(0, 4)) {
          doc.fillColor(C.body).font(fonts.regular).fontSize(9.5).text(`• ${clean(r)}`, x0, yy, { width: inner });
          yy = doc.y + 2;
        }
      }
      if (job.issues.length) {
        label('Possible eligibility issues', x0, yy);
        yy += 16;
        for (const r of job.issues.slice(0, 3)) {
          doc.fillColor(C.amber).font(fonts.regular).fontSize(9.5).text(`• ${clean(r)}`, x0, yy, { width: inner });
          yy = doc.y + 2;
        }
      }
      if (job.summary) {
        label('Description summary', x0, yy);
        doc.fillColor(C.body).font(fonts.regular).fontSize(9.5).text(clean(job.summary), x0, yy + 16, { width: inner, lineGap: 1.5 });
        yy = doc.y + 4;
      }

      // Apply link (clickable)
      label('Apply here', x0, yy);
      doc.fillColor(C.link).font(fonts.regular).fontSize(9).text(job.applyUrl, x0, yy + 16, { width: inner - 90, link: job.applyUrl, underline: true });
      const btnY = yy + 12;
      doc.roundedRect(left + contentW - pad - 78, btnY, 78, 22, 6).fill(C.brand);
      doc.fillColor('#ffffff').font(fonts.semibold).fontSize(9).text('Open listing', left + contentW - pad - 78, btnY + 6.5, { width: 78, align: 'center', link: job.applyUrl });
      doc.link(left + contentW - pad - 78, btnY, 78, 22, job.applyUrl);

      doc.y = top + h + 14;
      doc.x = left;
    });

    /* ---------------- Footer with page numbers ---------------- */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const fy = doc.page.height - 40;
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.moveTo(left, fy - 8).lineTo(left + contentW, fy - 8).lineWidth(0.5).strokeColor(C.line).stroke();
      doc.fillColor(C.faint).font(fonts.regular).fontSize(8)
        .text(`Internship Finder · Report generated ${input.generatedAt.toISOString().slice(0, 10)} · Match scores are estimates, not a guarantee of selection`, left, fy, { width: contentW - 80, lineBreak: false });
      doc.text(`Page ${i + 1} of ${range.count}`, left + contentW - 80, fy, { width: 80, align: 'right', lineBreak: false });
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}
