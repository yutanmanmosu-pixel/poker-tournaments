// 公開前チェック（SPEC.md 11章）が終わるまでは、config/site.yaml の noindex: true で検索エンジンを除ける
import type { APIRoute } from 'astro';
import { loadSiteConfig } from '../lib/config.ts';

export const GET: APIRoute = () => {
  const site = loadSiteConfig();
  const body = site.noindex ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nAllow: /\n';
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
