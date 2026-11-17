import asyncio
import json
import os
import platform
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from .protocol import DEVICE, ExperimentError, sha

BRANDS=['chrome','opera','whale','edge','brave']

def discover(overrides=None):
    overrides=overrides or {}
    home=Path.home();system=platform.system()
    candidates={brand:[] for brand in BRANDS}
    if system=='Windows':
        pf=Path(os.environ.get('PROGRAMFILES','C:/Program Files'))
        x86=Path(os.environ.get('PROGRAMFILES(X86)','C:/Program Files (x86)'))
        local=Path(os.environ.get('LOCALAPPDATA',home/'AppData/Local'))
        candidates={
            'chrome':[pf/'Google/Chrome/Application/chrome.exe',x86/'Google/Chrome/Application/chrome.exe',local/'Google/Chrome/Application/chrome.exe'],
            'edge':[x86/'Microsoft/Edge/Application/msedge.exe',pf/'Microsoft/Edge/Application/msedge.exe'],
            'brave':[pf/'BraveSoftware/Brave-Browser/Application/brave.exe',local/'BraveSoftware/Brave-Browser/Application/brave.exe'],
            'whale':[pf/'Naver/Naver Whale/Application/whale.exe',x86/'Naver/Naver Whale/Application/whale.exe',local/'Naver/Naver Whale/Application/whale.exe'],
            'opera':[local/'Programs/Opera/opera.exe',local/'Programs/Opera/launcher.exe',pf/'Opera/opera.exe',pf/'Opera/launcher.exe']}
    elif system=='Darwin':
        names={'chrome':('Google Chrome','Google Chrome'),'edge':('Microsoft Edge','Microsoft Edge'),
               'brave':('Brave Browser','Brave Browser'),'opera':('Opera','Opera'),'whale':('Whale','Whale')}
        candidates={brand:[Path('/Applications')/(app+'.app')/'Contents/MacOS'/binary,home/'Applications'/(app+'.app')/'Contents/MacOS'/binary] for brand,(app,binary) in names.items()}
    else:
        names={'chrome':['google-chrome','google-chrome-stable'],'edge':['microsoft-edge','microsoft-edge-stable'],
               'brave':['brave-browser','brave'],'opera':['opera'],'whale':['whale','naver-whale']}
        candidates={brand:[Path(path) for name in options if (path:=shutil.which(name))] for brand,options in names.items()}
    found={}
    for brand in BRANDS:
        options=[Path(overrides[brand]).expanduser()] if overrides.get(brand) else candidates[brand]
        found[brand]=next((str(path.resolve()) for path in options if path.is_file()),None)
        if system=='Linux' and found[brand]:
            # Vendor shell wrappers can stay unchanged across browser updates.
            # Pin and launch the actual sibling binary instead.
            name={'chrome':'chrome','edge':'msedge','brave':'brave','whale':'whale','opera':'opera'}[brand]
            binary=Path(found[brand]).with_name(name)
            if binary.is_file():
                with binary.open('rb') as stream:elf=stream.read(4)==b'\x7fELF'
                if elf:found[brand]=str(binary.resolve())
    return found

def validate_origin(origin):
    url=urlsplit(origin)
    if url.scheme!='http' or url.hostname not in ('localhost','127.0.0.1') or url.username or url.password or url.path not in ('','/') or url.query or url.fragment:
        raise ExperimentError('Observer origin must be a local HTTP origin with no path/query')
    return origin.rstrip('/')

def clone_profile(source,destination):
    source=Path(source);destination=Path(destination)
    if destination.exists():raise ExperimentError('Working profile destination already exists')
    # Seeds are cold browser profiles. Never clone a live default user profile.
    shutil.copytree(source,destination,ignore=shutil.ignore_patterns(
        'SingletonLock','SingletonSocket','SingletonCookie','DevToolsActivePort','lockfile',
        'Cache','Code Cache','GPUCache','ShaderCache','GrShaderCache','DawnCache','Crashpad'))

class BrowserWorker:
    def __init__(self,brand,executable,profile,origin):
        self.brand=brand;self.executable=executable;self.profile=Path(profile);self.origin=validate_origin(origin)
        self.context=None
        self.browser=None;self.process=None;self.log=None

    async def launch_cdp(self,playwright):
        # Whale's Windows launcher does not retain Playwright's inherited pipe.
        # A fresh profile and an OS-assigned loopback port keep this isolated.
        self.profile.mkdir(parents=True,exist_ok=True)
        self.launch_args=['--user-data-dir='+str(self.profile.resolve()),'--remote-debugging-port=0',
                          '--remote-debugging-address=127.0.0.1','--no-first-run','--no-default-browser-check']
        if platform.system()=='Linux':
            # Match Playwright's dedicated-profile backend, without desktop
            # keyring prompts when restoring a cold profile. No HID grant changes.
            self.launch_args.append('--password-store=basic')
        self.log=(self.profile.parent/(self.brand+'-launch.log')).open('ab')
        self.process=subprocess.Popen([self.executable,*self.launch_args,'about:blank'],stdout=self.log,stderr=self.log)
        endpoint=self.profile/'DevToolsActivePort'
        for _ in range(240):
            if endpoint.exists():
                lines=endpoint.read_text().splitlines()
                if len(lines)>=2:
                    self.browser=await playwright.chromium.connect_over_cdp('ws://127.0.0.1:'+lines[0]+lines[1],timeout=15000)
                    self.context=self.browser.contexts[0]
                    return
            await asyncio.sleep(.25)
        raise ExperimentError('Browser CDP startup timed out; see '+str(self.log.name))

    async def launch(self,playwright,mode='run'):
        self.launch_args=['--no-first-run','--no-default-browser-check','--disable-session-crashed-bubble']
        if self.brand=='whale' or (self.brand=='opera' and DEVICE=='monsgeek-m2-v5-us'):await self.launch_cdp(playwright)
        else:
            self.context=await playwright.chromium.launch_persistent_context(
                str(self.profile),executable_path=self.executable,headless=False,no_viewport=True,
                chromium_sandbox=True,args=self.launch_args)
        pages=self.context.pages
        self.page=pages[0] if pages else await self.context.new_page()
        for page in pages[1:]:await page.close()
        await self.page.goto(self.origin+'/observer.html?mode='+mode,wait_until='load',timeout=30000)
        await self.page.wait_for_function("window.e2Observer?.apiVersion === 'e2-permission-observer-v1'",timeout=30000)
        self.environment=await self.page.evaluate('e2Observer.environment()')
        self.environment.update(brand=self.brand,executable=self.executable,executableSha256=sha(Path(self.executable).read_bytes()),
                                sandboxPolicy='browser-default (no disable flag)' if self.browser else 'chromium_sandbox=True',
                                automation=('Playwright CDP attached headful profile' if self.browser else 'Playwright persistent headful context')+'; no permission override')
        session=await self.context.new_cdp_session(self.page)
        try:
            self.environment['cdpVersion']=await session.send('Browser.getVersion')
            try:self.environment['commandLine']=await session.send('Browser.getBrowserCommandLine')
            except Exception as error:self.environment['commandLineUnavailable']=str(error)
            self.environment['explicitLaunchArgs']=self.launch_args
        finally:await session.detach()
        return self.environment

    async def observe(self,row,samples,interval):
        try:
            return await asyncio.wait_for(self.page.evaluate(
                'args => e2Observer.observe(args.row, args.options)',{'row':row,'options':{'samples':samples,'intervalMs':interval}}),120)
        except Exception as error:return {'status':'error','E':None,'error':str(error),'grantPromptCalled':False}

    async def verify(self,row):
        try:return await asyncio.wait_for(self.page.evaluate('row => e2Observer.verify(row)',row),30)
        except asyncio.TimeoutError:
            # A timed-out evaluation may still hold HID: close its process before the next transition.
            await self.close()
            return {'status':'error','error':'Browser INFO verification timed out; context closed'}
        except Exception as error:return {'status':'error','error':str(error)}

    async def close(self):
        if self.browser is not None:
            session=await self.browser.new_browser_cdp_session()
            await session.send('Browser.close')
            self.browser=None;self.context=None
        if self.context is not None:
            await self.context.close();self.context=None
        if self.process is not None:
            try:await asyncio.to_thread(self.process.wait,10)
            except subprocess.TimeoutExpired:
                self.process.terminate()
                await asyncio.to_thread(self.process.wait,10)
            self.process=None
        if self.log is not None:self.log.close();self.log=None
