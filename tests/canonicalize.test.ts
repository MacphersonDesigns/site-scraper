import { describe, expect, it } from 'vitest';
import {
  canonicalIdentity,
  groupCandidates,
  identitiesMatch,
  isDerivativeUrl,
  mergeAltText,
  mergeReferences,
  normalizeFilename,
  normalizeUrl,
  probableOriginalUrl,
  rankCandidates,
  selectWinner,
} from '../src/assets/canonicalize';
import type { AssetCandidate } from '../src/types';

const UPLOADS = 'https://providencehouse.net/wp-content/uploads';

describe('normalizeUrl', () => {
  it('drops cache-busting parameters', () => {
    expect(normalizeUrl('https://x.test/a.jpg?ver=1.2')).toBe('https://x.test/a.jpg');
  });

  it('drops the fragment', () => {
    expect(normalizeUrl('https://x.test/a.jpg#top')).toBe('https://x.test/a.jpg');
  });

  it('keeps meaningful parameters', () => {
    expect(normalizeUrl('https://x.test/a.jpg?crop=face')).toContain('crop=face');
  });
});

describe('normalizeFilename', () => {
  it('strips a WordPress resize suffix', () => {
    expect(normalizeFilename('ProvidenceHouseMinot-Entrance-150x150.jpg')).toBe(
      'ProvidenceHouseMinot-Entrance.jpg',
    );
  });

  it('strips the -scaled marker', () => {
    expect(normalizeFilename('DSC05214-scaled.jpg')).toBe('DSC05214.jpg');
  });

  it('strips an Elementor optimizer hash', () => {
    expect(
      normalizeFilename('Brent-1-rl3a7qf20olwcdlk378jo5b3bluuqgpiy1p2fvb820.webp'),
    ).toBe('Brent-1.webp');
  });

  it('strips all three markers at once', () => {
    // A real Providence House URL carrying scaled + dedupe index + hash.
    expect(
      normalizeFilename(
        'Providence-House-Headshots-Arnegard-02-scaled-1-rkb7huw3fx35c4431pf2ahveep7gjoayoolarr0g3s.webp',
      ),
    ).toBe('Providence-House-Headshots-Arnegard-02-1.webp');
  });

  it('preserves a -{n} dedupe index, which may be a distinct upload', () => {
    expect(normalizeFilename('Bonnie-Hughes-1.webp')).toBe('Bonnie-Hughes-1.webp');
  });

  it('leaves an already-clean filename untouched', () => {
    expect(normalizeFilename('DSC05214.jpg')).toBe('DSC05214.jpg');
  });

  it('does not mistake hyphenated words for an optimizer hash', () => {
    const name = 'Providence-House-Arnegard-Residential-Treatment-Facility.jpg';
    expect(normalizeFilename(name)).toBe(name);
  });
});

describe('isDerivativeUrl', () => {
  it('flags a resize suffix', () => {
    expect(isDerivativeUrl(`${UPLOADS}/2023/12/a-150x150.jpg`)).toBe(true);
  });

  it('flags a scaled file', () => {
    expect(isDerivativeUrl(`${UPLOADS}/2024/01/DSC05214-scaled.jpg`)).toBe(true);
  });

  it('flags an Elementor thumbs path', () => {
    expect(isDerivativeUrl(`${UPLOADS}/elementor/thumbs/Brent-1.webp`)).toBe(true);
  });

  it('does not flag a plain original', () => {
    expect(isDerivativeUrl(`${UPLOADS}/2024/01/DSC05214.jpg`)).toBe(false);
  });
});

describe('canonicalIdentity', () => {
  it('scopes an ordinary upload to its directory', () => {
    const identity = canonicalIdentity(`${UPLOADS}/2023/12/entrance-150x150.jpg`);
    expect(identity.key).toBe('entrance.jpg');
    expect(identity.scope).toContain('/2023/12');
    expect(identity.isDerivative).toBe(true);
  });

  it('gives derivative paths a wildcard scope', () => {
    const identity = canonicalIdentity(
      `${UPLOADS}/elementor/thumbs/Brent-1-rl3a7qf20olwcdlk378jo5b3bluuqgpiy1p2fvb820.webp`,
    );
    expect(identity.key).toBe('brent-1.webp');
    expect(identity.scope).toBe('*');
  });
});

describe('identitiesMatch', () => {
  it('matches identical keys in the same directory', () => {
    const a = canonicalIdentity(`${UPLOADS}/2023/12/entrance-150x150.jpg`);
    const b = canonicalIdentity(`${UPLOADS}/2023/12/entrance.jpg`);
    expect(identitiesMatch(a, b)).toBe(true);
  });

  it('refuses to merge same-named uploads from different months', () => {
    // The false-merge this scoping exists to prevent.
    const a = canonicalIdentity(`${UPLOADS}/2023/12/logo.png`);
    const b = canonicalIdentity(`${UPLOADS}/2024/06/logo.png`);
    expect(identitiesMatch(a, b)).toBe(false);
  });

  it('matches an Elementor thumb to its source in another directory', () => {
    const thumb = canonicalIdentity(
      `${UPLOADS}/elementor/thumbs/Brent-1-rl3a7qf20olwcdlk378jo5b3bluuqgpiy1p2fvb820.webp`,
    );
    const source = canonicalIdentity(`${UPLOADS}/2024/03/Brent-1.webp`);
    expect(identitiesMatch(thumb, source)).toBe(true);
  });

  it('keeps different keys apart', () => {
    const a = canonicalIdentity(`${UPLOADS}/2023/12/Bonnie-Hughes.webp`);
    const b = canonicalIdentity(`${UPLOADS}/2023/12/Bonnie-Hughes-1.webp`);
    expect(identitiesMatch(a, b)).toBe(false);
  });
});

describe('groupCandidates', () => {
  const dom = (url: string, extra: Partial<AssetCandidate> = {}): AssetCandidate => ({
    url,
    source: 'dom',
    ...extra,
  });

  it('collapses resize variants of one image', () => {
    const groups = groupCandidates([
      dom(`${UPLOADS}/2023/12/entrance-150x150.jpg`),
      dom(`${UPLOADS}/2023/12/entrance-1024x683.jpg`),
      dom(`${UPLOADS}/2023/12/entrance.jpg`),
    ]);
    expect(groups.size).toBe(1);
    expect([...groups.values()][0]).toHaveLength(3);
  });

  it('collapses an Elementor thumb with its source', () => {
    const groups = groupCandidates([
      dom(`${UPLOADS}/elementor/thumbs/Brent-1-rl3a7qf20olwcdlk378jo5b3bluuqgpiy1p2fvb820.webp`),
      dom(`${UPLOADS}/2024/03/Brent-1.webp`),
    ]);
    expect(groups.size).toBe(1);
  });

  it('keeps distinct images apart', () => {
    const groups = groupCandidates([
      dom(`${UPLOADS}/2023/12/a.jpg`),
      dom(`${UPLOADS}/2023/12/b.jpg`),
    ]);
    expect(groups.size).toBe(2);
  });

  it('keeps same-named uploads from different months apart', () => {
    const groups = groupCandidates([
      dom(`${UPLOADS}/2023/12/logo.png`),
      dom(`${UPLOADS}/2024/06/logo.png`),
    ]);
    expect(groups.size).toBe(2);
  });
});

describe('rankCandidates', () => {
  it('prefers a more trusted source', () => {
    const ranked = rankCandidates([
      { url: 'https://x.test/a.jpg', source: 'dom', width: 2000 },
      { url: 'https://x.test/b.jpg', source: 'rest', width: 100 },
    ]);
    expect(ranked[0].source).toBe('rest');
  });

  it('prefers larger pixel area within one source', () => {
    const ranked = rankCandidates([
      { url: 'https://x.test/small.jpg', source: 'dom', width: 150, height: 150 },
      { url: 'https://x.test/large.jpg', source: 'dom', width: 1024, height: 683 },
    ]);
    expect(ranked[0].url).toContain('large');
  });

  it('prefers a non-derivative when size is unknown for both', () => {
    const ranked = rankCandidates([
      { url: `${UPLOADS}/2023/12/a-150x150.jpg`, source: 'dom' },
      { url: `${UPLOADS}/2023/12/a.jpg`, source: 'dom' },
    ]);
    expect(ranked[0].url).toBe(`${UPLOADS}/2023/12/a.jpg`);
  });

  it('prefers a lossless format on a true tie', () => {
    const ranked = rankCandidates([
      { url: 'https://x.test/a.webp', source: 'dom', width: 800, height: 600 },
      { url: 'https://x.test/a.png', source: 'dom', width: 800, height: 600 },
    ]);
    expect(ranked[0].url).toContain('.png');
  });

  it('does not mutate its input', () => {
    const input: AssetCandidate[] = [
      { url: 'https://x.test/a.jpg', source: 'dom', width: 100 },
      { url: 'https://x.test/b.jpg', source: 'rest', width: 100 },
    ];
    const copy = [...input];
    rankCandidates(input);
    expect(input).toEqual(copy);
  });
});

describe('selectWinner', () => {
  it('picks the REST original over a rendered thumbnail', () => {
    // The Providence House case: wp_dumpper got the original, site-scraper the thumb.
    const winner = selectWinner([
      { url: `${UPLOADS}/2023/12/entrance-150x150.jpg`, source: 'dom', width: 150, height: 150 },
      { url: `${UPLOADS}/2023/12/entrance.jpg`, source: 'rest', width: 1024, height: 683 },
    ]);
    expect(winner?.url).toBe(`${UPLOADS}/2023/12/entrance.jpg`);
  });

  it('returns undefined for an empty group', () => {
    expect(selectWinner([])).toBeUndefined();
  });
});

describe('probableOriginalUrl', () => {
  it('strips a resize suffix', () => {
    expect(probableOriginalUrl(`${UPLOADS}/2023/12/ProvidenceHouseMinot-Entrance-150x150.jpg`)).toBe(
      `${UPLOADS}/2023/12/ProvidenceHouseMinot-Entrance.jpg`,
    );
  });

  it('strips the -scaled marker', () => {
    expect(probableOriginalUrl(`${UPLOADS}/2024/01/DSC05214-scaled.jpg`)).toBe(
      `${UPLOADS}/2024/01/DSC05214.jpg`,
    );
  });

  it('returns undefined when there is nothing to strip', () => {
    expect(probableOriginalUrl(`${UPLOADS}/2024/01/DSC05214.jpg`)).toBeUndefined();
  });

  it('declines to guess for derivative paths, whose source lives elsewhere', () => {
    expect(
      probableOriginalUrl(
        `${UPLOADS}/elementor/thumbs/Brent-1-rl3a7qf20olwcdlk378jo5b3bluuqgpiy1p2fvb820.webp`,
      ),
    ).toBeUndefined();
  });

  it('returns undefined for a malformed URL', () => {
    expect(probableOriginalUrl('not a url')).toBeUndefined();
  });
});

describe('mergeReferences', () => {
  it('unions referencing pages without duplicates', () => {
    const merged = mergeReferences([
      { url: 'a', source: 'dom', referencedBy: ['/home', '/about'] },
      { url: 'b', source: 'dom', referencedBy: ['/about', '/contact'] },
    ]);
    expect(merged.sort()).toEqual(['/about', '/contact', '/home']);
  });

  it('handles candidates with no references', () => {
    expect(mergeReferences([{ url: 'a', source: 'dom' }])).toEqual([]);
  });
});

describe('mergeAltText', () => {
  it('keeps the most descriptive alt text', () => {
    const alt = mergeAltText([
      { url: 'a', source: 'network' },
      { url: 'b', source: 'dom', alt: 'Providence House exterior entrance' },
      { url: 'c', source: 'dom', alt: 'photo' },
    ]);
    expect(alt).toBe('Providence House exterior entrance');
  });

  it('returns empty string when no candidate has alt text', () => {
    expect(mergeAltText([{ url: 'a', source: 'network' }])).toBe('');
  });
});
