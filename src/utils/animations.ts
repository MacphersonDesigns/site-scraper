import type { Page } from 'playwright';

/**
 * CSS to disable all animations, transitions, and scroll behavior
 */
const DISABLE_ANIMATIONS_CSS = `
*, *::before, *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
  scroll-behavior: auto !important;
}
`;

/**
 * CSS to ensure all content is visible (remove opacity/visibility hiders from animations)
 */
const REVEAL_CONTENT_CSS = `
*, *::before, *::after {
  opacity: 1 !important;
  visibility: visible !important;
}
`;

/**
 * Disable all CSS and JavaScript animations on a page
 * This ensures consistent screenshots without animation artifacts
 */
export async function disablePageAnimations(page: Page): Promise<void> {
  // Inject CSS to disable animations
  await page.addStyleTag({
    content: DISABLE_ANIMATIONS_CSS,
  });

  // Inject CSS to reveal any hidden content
  await page.addStyleTag({
    content: REVEAL_CONTENT_CSS,
  });

  // Override JavaScript animation APIs
  await page.evaluate(() => {
    // Override requestAnimationFrame to immediately execute callbacks
    const originalRAF = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
      callback(0);
      return 0;
    };

    // Override cancelAnimationFrame to do nothing
    window.cancelAnimationFrame = (): void => {};

    // Try to cancel any pending animations via Web Animations API
    try {
      const animations = document.getAnimations?.() || [];
      for (const animation of animations) {
        animation.finish();
      }
    } catch {
      // Web Animations API may not be available, ignore
    }
  });
}

/**
 * Ensure all content is visible and loaded before taking screenshot
 * This function:
 * 1. Scrolls the page to trigger lazy-loaded content
 * 2. Waits for images to load
 * 3. Waits for any remaining transitions to complete
 */
export async function ensureContentVisible(page: Page): Promise<void> {
  // Scroll to top first
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(200);

  // Get page dimensions
  const dimensions = await page.evaluate(() => {
    return {
      height: Math.max(
        document.body.scrollHeight,
        document.body.offsetHeight,
        document.documentElement.clientHeight,
        document.documentElement.scrollHeight,
        document.documentElement.offsetHeight
      ),
      width: Math.max(
        document.body.scrollWidth,
        document.body.offsetWidth,
        document.documentElement.clientWidth,
        document.documentElement.scrollWidth,
        document.documentElement.offsetWidth
      ),
    };
  });

  // Scroll through the page in chunks to trigger lazy loading
  const viewportHeight = await page.evaluate(() => window.innerHeight);
  const scrollSteps = Math.ceil(dimensions.height / viewportHeight);

  for (let i = 0; i <= scrollSteps; i++) {
    const scrollY = Math.min(i * viewportHeight, dimensions.height);
    await page.evaluate((y) => {
      window.scrollTo(0, y);
    }, scrollY);
    await page.waitForTimeout(300); // Wait for lazy-loaded content
  }

  // Scroll back to top
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(200);

  // Wait for all images to load
  await page.evaluate(() => {
    return Promise.all(
      Array.from(document.images)
        .filter(img => !img.complete)
        .map(
          img =>
            new Promise((resolve, reject) => {
              img.onload = resolve;
              img.onerror = resolve; // Resolve even on error to not block
              // Timeout after 5 seconds
              setTimeout(resolve, 5000);
            })
        )
    );
  });

  // Wait for any remaining network activity
  try {
    await page.waitForLoadState('networkidle', { timeout: 5000 });
  } catch {
    // If networkidle times out, continue anyway
  }

  // Final wait for any CSS transitions that might still be completing
  await page.waitForTimeout(500);
}
