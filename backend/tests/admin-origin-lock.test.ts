import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * [CRITICAL] قفل المصدر للوحة التحكم (الخطوة 1 من الانتقال إلى Cloudflare Access).
 *
 * Basic Auth باقٍ كما هو؛ يُضاف أمامه شرطان معاً: الاتصال من نطاقات Cloudflare
 * (`geo` على `$realip_remote_addr`) وترويسة `X-OG-Edge-Auth` تساوي سرّاً في ملفٍّ على
 * الخادم وحده. `allow`/`deny` لا تصلح هنا: `cloudflare-real-ip.conf` يستبدل
 * `$remote_addr` بعنوان الزائر قبل مرحلة الوصول (ثبت على nginx 1.24 في 2026-12-03).
 * سلوك nginx نفسه (403/401/200 لـIPv4 وIPv6، الفشل المغلق) تحقّق منه حزامٌ في Docker
 * خارج المستودع؛ هذا الملف يثبّت النصّ الذي أُثبت سلوكه.
 */
const ROOT = path.resolve(process.cwd(), '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const ADMIN = {
  prod: {
    file: 'deploy/nginx/prod-admin.conf',
    host: 'admin.otakugalaxystore.com',
    geoVar: '$og_cf_edge_prod_admin',
    secretFile: '/etc/nginx/og-edge/prod-admin.conf',
    realm: 'Otaku Galaxy admin',
    htpasswd: '/etc/nginx/prod-admin.htpasswd',
  },
  staging: {
    file: 'deploy/nginx/staging-admin.conf',
    host: 'staging-admin.otakugalaxystore.com',
    geoVar: '$og_cf_edge_staging_admin',
    secretFile: '/etc/nginx/og-edge/staging-admin.conf',
    realm: 'Otaku Galaxy staging',
    htpasswd: '/etc/nginx/staging-store.htpasswd',
  },
} as const;

const NON_ADMIN = [
  'deploy/nginx/prod-api.conf',
  'deploy/nginx/staging-api.conf',
  'deploy/nginx/prod-store.conf',
  'deploy/nginx/staging-store.conf',
];

/** الأسطر الفعّالة: بلا تعليقات. */
const active = (conf: string) =>
  conf
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
    .join('\n');

/** كتل `server { … }` العليا بالترتيب (عدّ الأقواس على الأسطر الفعّالة). */
function serverBlocks(conf: string): string[] {
  const lines = active(conf).split('\n');
  const blocks: string[] = [];
  let depth = 0;
  let current: string[] | null = null;
  for (const line of lines) {
    if (depth === 0 && /^server\s*\{/.test(line)) current = [];
    if (current) current.push(line);
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    if (depth === 0 && current) {
      blocks.push(current.join('\n'));
      current = null;
    }
  }
  return blocks;
}

/** النطاقات بعد `set_real_ip_from` في المقتطف — المصدر الوحيد لنطاقات Cloudflare. */
function cloudflareRanges(): string[] {
  return [...read('deploy/nginx/snippets/cloudflare-real-ip.conf').matchAll(/^set_real_ip_from (\S+);$/gm)].map(
    (m) => m[1]!,
  );
}

/** حذف كتل قفل المصدر (من `# >>> og-origin-lock` إلى `# <<< og-origin-lock` + سطر فارغ). */
const stripLock = (conf: string) =>
  conf.replace(/^[ \t]*# >>> og-origin-lock.*\n[\s\S]*?^[ \t]*# <<< og-origin-lock\n\n/gm, '');

describe('[CRITICAL] قفل مصدر لوحة التحكم', () => {
  it('نطاقات Cloudflare في المقتطف كاملة: IPv4 وIPv6', () => {
    const ranges = cloudflareRanges();
    expect(ranges.filter((r) => r.includes(':')).length).toBe(7);
    expect(ranges.filter((r) => !r.includes(':')).length).toBe(15);
  });

  for (const [env, a] of Object.entries(ADMIN)) {
    describe(env, () => {
      const conf = read(a.file);
      const [http, https, ...rest] = serverBlocks(conf);

      it('كتلتا server فقط (80 و443) على اسم اللوحة وحده، بلا أحرف بدل ولا اسم API', () => {
        expect(rest).toEqual([]);
        for (const block of [http!, https!]) {
          expect([...block.matchAll(/server_name\s+([^;]+);/g)].map((m) => m[1])).toEqual([a.host]);
        }
        const names = [...active(conf).matchAll(/server_name\s+([^;]+);/g)].map((m) => m[1]!);
        for (const name of names) {
          expect(name).not.toMatch(/[*~]|^\.|api|^otakugalaxystore\.com$/);
        }
      });

      it('Basic Auth باقٍ على 443 كما هو، و`robots.txt` وحده خارجه', () => {
        expect(https).toContain(`auth_basic           "${a.realm}";`);
        expect(https).toContain(`auth_basic_user_file ${a.htpasswd};`);
        expect([...active(conf).matchAll(/auth_basic off;/g)]).toHaveLength(1);
        expect(https).toMatch(/location = \/robots\.txt \{\s*auth_basic off;/);
        expect(https).toContain('add_header X-Robots-Tag "noindex, nofollow, noarchive" always;');
        expect(https).toContain('include /etc/nginx/snippets/cloudflare-real-ip.conf;');
      });

      it('`geo` على عنوان الاتصال الفعلي بنطاقات Cloudflare نفسها، والافتراضي 0', () => {
        const geo = active(conf).match(/^geo (\S+) (\S+) \{\n([\s\S]*?)\n\}/m);
        expect(geo, 'geo block').not.toBeNull();
        expect(geo![1]).toBe('$realip_remote_addr');
        expect(geo![2]).toBe(a.geoVar);
        const entries = geo![3]!
          .split('\n')
          .map((l) => l.trim().split(/\s+/));
        expect(entries[0]).toEqual(['default', '0;']);
        const ranges = entries.slice(1);
        for (const r of ranges) expect(r[1]).toBe('1;');
        expect(ranges.map((r) => r[0]).sort()).toEqual(cloudflareRanges().sort());
        // لا يُعتمد على `allow`/`deny`: بعد real_ip تفحص عنوان الزائر لا عنوان Cloudflare.
        expect(active(conf)).not.toMatch(/^\s*(allow|deny)\s/m);
      });

      it('الشرطان معاً في كتلة 443 وحدها، والسرّ من ملفٍّ على الخادم يفشل مغلقاً', () => {
        const lock = [
          '    set $og_edge_secret "";',
          `    include ${a.secretFile};`,
          `    set $og_origin_lock "${a.geoVar}:$og_edge_secret:$http_x_og_edge_auth";`,
          '    if ($og_origin_lock !~ "^1:([0-9a-f]{64}):\\1$") {',
          '        return 403;',
          '    }',
        ].join('\n');
        expect(https).toContain(lock);
        expect(http).not.toMatch(/og_origin_lock|og-edge|x_og_edge/);
        // القفل على مستوى server (قبل أي location) فيشمل robots.txt والملفات الثابتة.
        expect(https!.indexOf(lock)).toBeLessThan(https!.indexOf('location '));
        // ملف السرّ مسارٌ ثابت لا نمط: غيابه يُفشل `nginx -t` بدل أن يُتجاوز.
        expect(a.secretFile).not.toMatch(/[*?[]/);
        // لا سرّ في Git: لا قيمة ست عشرية بطول 64 في أي ملف nginx.
        expect(conf).not.toMatch(/[0-9a-f]{64}/i);
      });

      if (env === 'prod') {
        it('تحويل الاسم بنقطة أخيرة وكل الرؤوس الأمنية وCSP باقية، والتحويل قبل القفل', () => {
          const redirect = 'if ($http_host ~ "\\.(:[0-9]+)?$") {\n        return 301 https://admin.otakugalaxystore.com$request_uri;';
          expect(https).toContain(redirect);
          expect(https!.indexOf(redirect)).toBeLessThan(https!.indexOf('$og_origin_lock'));
          for (const header of [
            'Strict-Transport-Security "max-age=31536000" always',
            'X-Frame-Options "DENY" always',
            'X-Content-Type-Options "nosniff" always',
            'Referrer-Policy "no-referrer" always',
            'Permissions-Policy "camera=(), microphone=(), geolocation=()" always',
            "frame-ancestors 'none'",
            'connect-src \'self\' https://api.otakugalaxystore.com https://*.googleapis.com;',
          ]) {
            expect(https).toContain(header);
          }
          expect(stripLock(conf)).not.toContain('og-origin-lock');
        });
      }
    });
  }

  it('متغيّر `geo` مختلف لكل لوحة (الإنتاج والاختبار المسبق على خادمٍ واحد)', () => {
    expect(ADMIN.prod.geoVar).not.toBe(ADMIN.staging.geoVar);
    expect(ADMIN.prod.secretFile).not.toBe(ADMIN.staging.secretFile);
  });

  it('staging-admin.conf هو الملف الحيّ المفحوص بعينه، بعد حذف كتل القفل وحدها', () => {
    // sha256 لـ/etc/nginx/sites-available/staging-admin.conf: ثُبّت بـR1 في 2026-11-01 وبقي هو
    // نفسه في الفحص القرائي 2026-11-19.
    const live = stripLock(read(ADMIN.staging.file));
    expect(live).not.toContain('og-origin-lock');
    expect(createHash('sha256').update(live).digest('hex')).toBe(
      'c907336b52ca1eea3529b4e86947db9616465839d8f4e778d258f30080fcda54',
    );
  });

  it('مواقع الـAPI والمتجر لا يمسّها القفل ولا Basic Auth جديد', () => {
    for (const file of NON_ADMIN) {
      const conf = read(file);
      expect(conf, file).not.toMatch(/og-origin-lock|og_origin_lock|og_edge|og-edge|x_og_edge|X-OG-Edge|og_cf_edge/i);
      expect(active(conf), file).not.toMatch(/^\s*(allow|deny)\s/m);
    }
    for (const file of ['deploy/nginx/prod-api.conf', 'deploy/nginx/staging-api.conf']) {
      expect(active(read(file)), file).not.toMatch(/auth_basic/);
    }
  });

  it('قالب السرّ في Git بلا سرّ، والملفات الحقيقية مُتجاهَلة', () => {
    const dir = path.join(ROOT, 'deploy/nginx/og-edge');
    expect(readdirSync(dir)).toEqual(['admin-edge-secret.conf.example']);
    const example = read('deploy/nginx/og-edge/admin-edge-secret.conf.example');
    const value = active(example).match(/^set \$og_edge_secret "([^"]*)";$/m);
    expect(value).not.toBeNull();
    // العنصر النائب لا يطابق صيغة السرّ: نسخه كما هو = 403 للجميع.
    expect(value![1]).not.toMatch(/^[0-9a-f]{64}$/);
    expect(read('.gitignore')).toMatch(/^deploy\/nginx\/og-edge\/\*\.conf$/m);
    expect(existsSync(path.join(dir, 'prod-admin.conf'))).toBe(false);
  });
});
