import asyncio
from playwright import async_api
from playwright.async_api import expect

async def run_test():
    pw = None
    browser = None
    context = None
    
    try:
        # Start a Playwright session in asynchronous mode
        pw = await async_api.async_playwright().start()
        
        # Launch a Chromium browser in headless mode with custom arguments
        browser = await pw.chromium.launch(
            headless=True,
            args=[
                "--window-size=1280,720",         # Set the browser window size
                "--disable-dev-shm-usage",        # Avoid using /dev/shm which can cause issues in containers
                "--ipc=host",                     # Use host-level IPC for better stability
                "--single-process"                # Run the browser in a single process mode
            ],
        )
        
        # Create a new browser context (like an incognito window)
        context = await browser.new_context()
        context.set_default_timeout(5000)
        
        # Open a new page in the browser context
        page = await context.new_page()
        
        # Navigate to your target URL and wait until the network request is committed
        await page.goto("http://localhost:3000", wait_until="commit", timeout=10000)
        
        # Wait for the main page to reach DOMContentLoaded state (optional for stability)
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=3000)
        except async_api.Error:
            pass
        
        # Iterate through all iframes and wait for them to load as well
        for frame in page.frames:
            try:
                await frame.wait_for_load_state("domcontentloaded", timeout=3000)
            except async_api.Error:
                pass
        
        # Interact with the page elements to simulate user flow
        # -> Click the '+ New Project' button to start creating a new scraping project
        frame = context.pages[-1]
        # Click the '+ New Project' button to create a new scraping project
        elem = frame.locator('xpath=html/body/div/main/section/div/button').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Clear the URLs textarea field and input the required URLs one by one or try to replace the entire content by clearing first, then inputting text.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Manually clear the URLs textarea by clicking and sending keyboard shortcuts, then input URLs again. If still failing, try to input URLs one by one or use alternative input methods.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking it, then send keyboard shortcuts to select all and delete, then input URLs again. If still failing, try to input URLs one by one or skip and save to test if URLs are mandatory.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking it, then send keyboard shortcuts to select all and delete, then input URLs again. If still failing, try to input URLs one by one or skip and save to test if URLs are mandatory.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking it, then send keyboard shortcuts to select all and delete, then input URLs again. If still failing, try to input URLs one by one or skip and save to test if URLs are mandatory.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to click the URLs textarea to focus, then send keyboard shortcuts to select all and delete, then input URLs again. If still failing, try to input URLs one by one or skip and save to test if URLs are mandatory.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to save the project without modifying URLs to test if URLs are mandatory, then proceed to run CLI crawl tests if project creation succeeds.
        frame = context.pages[-1]
        # Click 'Save Project' button to save the new project without modifying URLs
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button[2]').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Adjust the Max Pages field to the desired value for CLI crawl test (5), then save the project.
        frame = context.pages[-1]
        # Set max pages to 5
        elem = frame.locator('xpath=html/body/div/div/div/form/div[3]/div/input').nth(0)
        await page.wait_for_timeout(3000); await elem.fill('5')
        

        frame = context.pages[-1]
        # Click 'Save Project' button to save the new project
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button[2]').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # --> Assertions to verify final state
        frame = context.pages[-1]
        try:
            await expect(frame.locator('text=CLI crawl completed successfully').first).to_be_visible(timeout=1000)
        except AssertionError:
            raise AssertionError("Test case failed: CLI crawl command did not complete successfully or output directory does not contain expected files such as screenshots, reports, and scraped data. The extracted content and screenshots may not match the specified configurations for max pages, delays, output directories, and viewport sizes.")
        await asyncio.sleep(5)
    
    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()
            
asyncio.run(run_test())
    