// 取得したページを AI に渡す形にする（SPEC.md 5章の「取得」）。HTML は本文を Markdown にし、PDF はそのまま渡す
import { createHash } from 'node:crypto';
import { Readability } from '@mozilla/readability';
import { JSDOM, VirtualConsole } from 'jsdom';
import TurndownService from 'turndown';
import { isBlockedUrl } from '../lib/domains.ts';

export interface HtmlContent {
  /** ページの <title> */
  title: string;
  /** AI に渡す本文（先頭に「# タイトル」を付ける） */
  markdown: string;
  /** 本文の中の http(s) リンク（禁止ドメインを除く、出てきた順、重複なし） */
  links: string[];
  /** 本文の文字数（リンク先 URL と記号を除く）。JavaScript で描画するページかどうかの判定に使う */
  textLength: number;
}

/** 本文がこれより短ければ「中身が空」とみなし、ブラウザで描画し直す（SPEC.md 7章） */
export const EMPTY_TEXT_LENGTH = 200;

// 本文に要らない要素。画像・ロゴは転載しない（SPEC.md 7章）ので最初に消す
const JUNK =
  'script, style, noscript, template, link, meta, svg, canvas, iframe, object, embed, img, picture, video, audio, source, track, map, form, button, select, input, textarea, dialog';
// 本文の外側にあるメニュー類
const CHROME = 'nav, footer, [role="navigation"], [role="contentinfo"], [role="search"]';

function textOf(node: { textContent: string | null }): string {
  return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function absoluteHttpUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

function turndownFor(pageUrl: string, blockedDomains: readonly string[], links: Set<string>): TurndownService {
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
  td.addRule('link', {
    filter: 'a',
    replacement(content, node) {
      const text = content.trim();
      const href = (node as HTMLElement).getAttribute('href');
      const url = href ? absoluteHttpUrl(href, pageUrl) : null;
      // 禁止ドメインのリンクは AI にも渡さない（URL を保存させないため）
      if (url === null || isBlockedUrl(url, blockedDomains)) return text;
      links.add(url);
      if (text === '') return '';
      return `[${text}](${url})`;
    },
  });
  return td;
}

/** 本文の入れ物を選ぶ。main → article → Readability → body の順 */
function pickRoot(document: Document): Element {
  const byLength = (els: Element[]) => els.sort((a, b) => textOf(b).length - textOf(a).length)[0];
  const main = byLength([...document.querySelectorAll('main, [role="main"]')]);
  if (main && textOf(main).length >= EMPTY_TEXT_LENGTH) return main;
  const article = byLength([...document.querySelectorAll('article')]);
  if (article && textOf(article).length >= EMPTY_TEXT_LENGTH) return article;
  const parsed = new Readability(document.cloneNode(true) as Document, { charThreshold: 100 }).parse();
  if (parsed?.content && (parsed.textContent ?? '').replace(/\s+/g, ' ').trim().length >= 500) {
    const holder = document.createElement('div');
    holder.innerHTML = parsed.content;
    return holder;
  }
  return document.body ?? document.documentElement;
}

/** HTML を AI に渡す Markdown にする */
export function htmlToContent(html: string, pageUrl: string, blockedDomains: readonly string[]): HtmlContent {
  const dom = new JSDOM(html, { url: pageUrl, virtualConsole: new VirtualConsole() });
  const { document } = dom.window;
  const title = textOf(document.querySelector('title') ?? { textContent: '' });
  document.querySelectorAll(JUNK).forEach((n) => n.remove());
  const root = pickRoot(document);
  root.querySelectorAll(CHROME).forEach((n) => n.remove());

  const links = new Set<string>();
  const body = turndownFor(pageUrl, blockedDomains, links)
    .turndown(root.innerHTML)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  dom.window.close();

  const textLength = body
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/[#*_`>[\]|-]/g, '')
    .replace(/\s+/g, ' ')
    .trim().length;
  const markdown = title ? `# ${title}\n\n${body}` : body;
  return { title, markdown, links: [...links], textLength };
}

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** PDF のおおよそのページ数（トークン数の見積もりに使う） */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString('latin1');
  const pages = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  return Math.max(1, pages);
}
