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
        # -> Click the '+ New Project' button to start creating the first project.
        frame = context.pages[-1]
        # Click the '+ New Project' button to create a new scraping project
        elem = frame.locator('xpath=html/body/div/main/section/div/button').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Click the 'Save Project' button to save the first project.
        frame = context.pages[-1]
        # Click the 'Save Project' button to save the first scraping project
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button[2]').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Clear the URLs textarea by selecting all text and deleting using keyboard shortcuts, then re-enter URLs and try saving again.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for clearing
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Cancel the current project creation form to reset the state, then reopen the form and try to fill the URLs field again carefully before saving.
        frame = context.pages[-1]
        # Click the 'Cancel' button to close the new project form and reset the state
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Click the '+ New Project' button to open the new project creation form again.
        frame = context.pages[-1]
        # Click the '+ New Project' button to open the new project creation form
        elem = frame.locator('xpath=html/body/div/main/section/div/button').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Click the 'Save Project' button to save the first project.
        frame = context.pages[-1]
        # Click the 'Save Project' button to save the first project
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button[2]').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Clear the URLs textarea by focusing it, selecting all text, deleting it, then carefully re-enter a single URL and try saving the project again.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for clearing
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to manually clear the URLs textarea by focusing it, sending keyboard shortcuts to select all and delete, then re-enter a single URL and attempt to save again.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for clearing
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to clear the URLs textarea by clicking to focus, sending keyboard shortcuts Control+A and Backspace to delete, then re-enter a single URL and try saving again.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for clearing
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Try to manually clear the URLs textarea by clicking to focus, sending keyboard shortcuts Control+A and Backspace to delete, then re-enter a single URL and attempt to save again.
        frame = context.pages[-1]
        # Focus the URLs textarea to prepare for clearing
        elem = frame.locator('xpath=html/body/div/div/div/form/div[2]/textarea').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # -> Cancel the current project creation form to reset the state, then create a new project with minimal required fields and a single URL to test if the validation error persists.
        frame = context.pages[-1]
        # Click the 'Cancel' button to close the new project form and reset the state
        elem = frame.locator('xpath=html/body/div/div/div/form/div[7]/button').nth(0)
        await page.wait_for_timeout(3000); await elem.click(timeout=5000)
        

        # --> Assertions to verify final state
        frame = context.pages[-1]
        try:
            await expect(frame.locator('text=Persistent Project Storage Verified').first).to_be_visible(timeout=1000)
        except AssertionError:
            raise AssertionError("Test failed: Projects were not saved in persistent JSON storage or not loaded correctly after application restart as per the test plan.")
        await asyncio.sleep(5)
    
    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()
            
asyncio.run(run_test())
    