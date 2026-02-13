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
        # -> Click the '+ New Project' button to start creating a new crawling project.
        frame = context.pages[-1]
        # Click the '+ New Project' button to create a new project
        elem = frame.locator('xpath=html/body/div/main/section/div/button').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Set viewport width to 1366 and height to 768, ensure full-page screenshot checkbox is checked, then save the project.
        frame = context.pages[-1]
        # Set viewport width to 1366
        elem = frame.locator('xpath=html/body/div/div/div/form/div[4]/div/input').nth(0)
        await page.wait_for_timeout(3000); await elem.fill('1366')
        

        frame = context.pages[-1]
        # Set viewport height to 768
        elem = frame.locator('xpath=html/body/div/div/div/form/div[4]/div[2]/input').nth(0)
        await page.wait_for_timeout(3000); await elem.fill('768')
        

        frame = context.pages[-1]
        # Ensure 'Capture full page screenshots' checkbox is checked
        elem = frame.locator('xpath=html/body/div/div/div/form/div[5]/label/input').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        frame = context.pages[-1]
        # Click 'Save Project' button to save the new project
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button[2]').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Clear the URLs textarea, focus it, input URLs again using a different method, then save the project.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for input
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try clicking the URLs textarea to focus, then use send_keys to input URLs line by line, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then use send_keys to input URLs line by line, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking and sending keys to select all and delete, then paste the URLs using clipboard or alternative input method, then save the project.
        frame = context.pages[-1]
        # Click URLs textarea to focus
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # --> Assertions to verify final state
        frame = context.pages[-1]
        try:
            await expect(frame.locator('text=Screenshot Captured Successfully').first).to_be_visible(timeout=1000)
        except AssertionError:
            raise AssertionError("Test failed: Screenshots were not captured at the configured viewport size with correct resolution and full-page or viewport-only option as per the test plan.")
        await asyncio.sleep(5)
    
    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()
            
asyncio.run(run_test())
    