import { describe, it, expect } from 'vitest';
import { cleanImported, safeHtml, wordFile, AGREEMENT_KINDS, type AgreementDoc } from '../../src/lib/agreementDocs';

describe('agreement documents — Word import tidy-up', () => {
  it('takes the cover picture and empty paragraphs out of the text', () => {
    const out = cleanImported('<p><img src="" alt="__cover__" /></p><h1>1. Parties</h1><p></p><p><strong> </strong></p><p>Text</p>');
    expect(out).toBe('<h1>1. Parties</h1><p>Text</p>');
  });
  it('turns Word bullets used as labels in table cells into plain paragraphs', () => {
    expect(cleanImported('<table><tr><td><ul><li><strong>Name</strong></li></ul></td><td>x</td></tr></table>'))
      .toBe('<table><tr><td><p><strong>Name</strong></p></td><td>x</td></tr></table>');
  });
  it('has the three agreements', () => {
    expect(AGREEMENT_KINDS.map((k) => k.kind)).toEqual(['owner', 'driver', 'renter']);
  });
});

describe('agreement documents — saved text is made safe before printing', () => {
  it('removes scripts, event handlers and javascript: links', () => {
    const out = safeHtml('<p onclick="x()">Hi<script>alert(1)</script></p><a href="javascript:alert(1)">l</a><img src="x" onerror="alert(1)"><iframe src="https://e.com"></iframe>');
    expect(out).not.toMatch(/script|onclick|onerror|javascript|iframe/i);
    expect(out).toContain('<p>Hi</p>');
  });
  it('keeps what an agreement uses: headings, tables, alignment, pictures, page breaks', () => {
    const html = '<h1>Title</h1><p style="text-align: center">c</p><table><tbody><tr><td colspan="2"><p>a</p></td></tr></tbody></table><img src="https://x.supabase.co/a.png" alt="logo"><hr class="page-break">';
    expect(safeHtml(html)).toBe(html);
  });
  it('unwraps unknown tags but keeps their text', () => {
    expect(safeHtml('<section><p>kept</p></section>')).toBe('<p>kept</p>');
  });
  it('the Word copy carries the cleaned text and turns page breaks into Word page breaks', async () => {
    const d: AgreementDoc = { id: '1', kind: 'owner', version: 2, title: 'T', html: '<p>A</p><hr class="page-break"><p onclick="x">B</p>', header: 'javascript:alert(1)', createdAt: '' };
    const text = await wordFile(d).text();
    expect(text).toContain('page-break-before:always');
    expect(text).not.toMatch(/onclick|javascript:/);
  });
});
