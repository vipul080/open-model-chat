// The Mac app: a window around the page that app.py serves. It starts app.py with the Python inside the app,
// and stops it again on quit. Built by mac/build.sh.
import AppKit
import AVFoundation
import WebKit

let port = UserDefaults.standard.integer(forKey: "port") > 0 ? UserDefaults.standard.integer(forKey: "port") : 18765
let home = URL(string: "http://127.0.0.1:\(port)/")!
let releases = URL(string: "https://github.com/vipul080/open-model-chat/releases/latest")!
let testing = CommandLine.arguments.contains("--self-test")

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, NSWindowDelegate {
    var window: NSWindow!, web: WKWebView!
    var server: Process?, hold: Pipe?, quitting = false
    var saved: [ObjectIdentifier: URL] = [:]

    // ---------- the server
    let data = testing ? FileManager.default.temporaryDirectory.appendingPathComponent("omc-self-test-\(getpid())")
        : FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Open Model Chat")
    var workspace: URL {
        if testing { return data.appendingPathComponent("workspace") }
        if let p = UserDefaults.standard.string(forKey: "workspace"), FileManager.default.fileExists(atPath: p) { return URL(fileURLWithPath: p) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("OpenModelChat-Workspace")
    }
    func python() -> String? {
        #if arch(arm64)
        let inside = Bundle.main.resourceURL!.appendingPathComponent("python-arm64/bin/python3.13").path
        #else
        let inside = Bundle.main.resourceURL!.appendingPathComponent("python-x86_64/bin/python3.13").path
        #endif
        // a copy built without Python inside (for development) uses the one on this Mac
        return [inside, "/opt/homebrew/bin/python3", "/usr/local/bin/python3"].first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    func startServer() {
        guard let python = python() else { return fail("Part of the app is missing. Download it again.") }
        try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let log = data.appendingPathComponent("app.log")
        FileManager.default.createFile(atPath: log.path, contents: nil, attributes: [.posixPermissions: 0o600])
        let p = Process(), pipe = Pipe()
        p.executableURL = URL(fileURLWithPath: python)
        p.arguments = ["-I", "-B", Bundle.main.resourceURL!.appendingPathComponent("app/app.py").path, "--app", data.path, "--port", String(port), "--workspace", workspace.path]
        p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        p.standardInput = pipe  // closes when this app ends in any way, and the server stops with it
        if let h = try? FileHandle(forWritingTo: log) { p.standardOutput = h; p.standardError = h }
        p.terminationHandler = { [weak self] q in
            DispatchQueue.main.async {
                guard let self = self, self.server === q, !self.quitting else { return }
                let said = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
                self.fail(said.contains("Address already in use") ? "Another program is using the connection this app needs (port \(port)). Is a second copy of Open Model Chat open? Quit it, then try again."
                          : "The app's inner part stopped.\n\n" + String(said.suffix(600)))
            }
        }
        do { try p.run() } catch { return fail("The app's inner part couldn't start: \(error.localizedDescription)") }
        server = p; hold = pipe
        waitForServer(p, tries: 150)
    }
    func waitForServer(_ p: Process, tries: Int) {
        var ask = URLRequest(url: home); ask.timeoutInterval = 2
        URLSession.shared.dataTask(with: ask) { _, answer, _ in
            DispatchQueue.main.async {
                guard self.server === p, p.isRunning else { return }
                if (answer as? HTTPURLResponse)?.statusCode == 200 { self.web.load(URLRequest(url: home)) }
                else if tries > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.waitForServer(p, tries: tries - 1) } }
                else { self.fail("The app's inner part didn't answer.") }
            }
        }.resume()
    }
    func stopServer() {
        guard let p = server else { return }
        server = nil
        try? hold?.fileHandleForWriting.close()
        if p.isRunning { p.terminate() }
        let until = Date().addingTimeInterval(5)
        while p.isRunning && Date() < until { usleep(50_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
    }
    func restart() { stopServer(); startServer() }
    func fail(_ text: String) {
        if testing { print("SELF-TEST FAILED: \(text)"); stopServer(); exit(1) }
        let a = NSAlert(); a.messageText = "Open Model Chat can't run"; a.informativeText = text
        a.addButton(withTitle: "Try Again"); a.addButton(withTitle: "Quit")
        if a.runModal() == .alertFirstButtonReturn { restart() } else { NSApp.terminate(nil) }
    }

    // ---------- the window and menus
    func applicationDidFinishLaunching(_ n: Notification) {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = testing ? .nonPersistent() : .default()
        c.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1180, height: 800), configuration: c)
        web.navigationDelegate = self; web.uiDelegate = self; web.allowsMagnification = true
        window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Open Model Chat"; window.contentView = web; window.minSize = NSSize(width: 420, height: 480)
        window.isReleasedWhenClosed = false; window.delegate = self; window.center(); window.setFrameAutosaveName("main")
        window.tabbingMode = .disallowed
        NSApp.mainMenu = menus()
        if testing { DispatchQueue.main.asyncAfter(deadline: .now() + 50) { self.fail("The page didn't load in 50 seconds.") } }
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        startServer()
    }
    func menus() -> NSMenu {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) { let m = NSMenu(title: title), i = NSMenuItem(); items.forEach(m.addItem); i.submenu = m; bar.addItem(i) }
        func item(_ t: String, _ a: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.keyEquivalentModifierMask = mods; i.target = target; return i
        }
        let line = NSMenuItem.separator
        menu("Open Model Chat", [item("About Open Model Chat", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), item("Look for a New Version…", #selector(newVersion), target: self), line(),
                                 item("Hide Open Model Chat", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), line(),
                                 item("Quit Open Model Chat", #selector(NSApplication.terminate(_:)), "q")])
        menu("File", [item("Choose Workspace Folder…", #selector(chooseFolder), target: self), item("Show Workspace in Finder", #selector(showFolder), target: self), line(), item("Close Window", #selector(NSWindow.performClose(_:)), "w")])
        menu("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), line(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
                      item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("View", [item("Reload", #selector(reload), "r", target: self), line(), item("Actual Size", #selector(normal), "0", target: self), item("Zoom In", #selector(bigger), "+", target: self), item("Zoom Out", #selector(smaller), "-", target: self), line(),
                      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        menu("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:)))])
        return bar
    }
    @objc func newVersion() { NSWorkspace.shared.open(releases) }
    @objc func showFolder() { NSWorkspace.shared.open(workspace) }
    @objc func reload() { web.reload() }
    @objc func normal() { web.pageZoom = 1 }
    @objc func bigger() { web.pageZoom = min(3, web.pageZoom * 1.1) }
    @objc func smaller() { web.pageZoom = max(0.5, web.pageZoom / 1.1) }
    @objc func chooseFolder() {
        let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true; p.directoryURL = workspace
        p.message = "The model can only read and change files in this folder. Replies that are being written will stop."; p.prompt = "Use This Folder"
        p.beginSheetModal(for: window) { r in
            guard r == .OK, let u = p.url else { return }
            let chosen = u.resolvingSymlinksInPath().path
            if NSHomeDirectory() == chosen || NSHomeDirectory().hasPrefix(chosen == "/" ? "/" : chosen + "/") {
                let a = NSAlert(); a.messageText = "Choose a smaller folder"; a.informativeText = "With this one, the model could change everything of yours. Make a new folder for it instead."; a.runModal(); return
            }
            UserDefaults.standard.set(u.path, forKey: "workspace"); self.restart()
        }
    }
    // Closing the window keeps replies running; the Dock icon brings it back. Quit stops everything.
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }
    func applicationWillTerminate(_ n: Notification) { quitting = true; stopServer() }

    // ---------- the page: only our own server inside the window, everything else in the browser
    func ours(_ u: URL?) -> Bool { u?.host == "127.0.0.1" && u?.port == port && (u?.scheme == "http" || u?.scheme == "blob") }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        if a.shouldPerformDownload { return done(.download) }
        let u = a.request.url
        if !(a.targetFrame?.isMainFrame ?? true) || ours(u) { return done(.allow) }
        if a.navigationType == .linkActivated && a.targetFrame != nil { openOutside(u) }
        done(a.targetFrame == nil ? .allow : .cancel)  // a new window is handled below
    }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler done: @escaping (WKNavigationResponsePolicy) -> Void) {
        let how = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        done(how.hasPrefix("attachment") || !r.canShowMIMEType ? .download : .allow)
    }
    func openOutside(_ u: URL?) { if let u = u, ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if a.sourceFrame.isMainFrame { openOutside(a.request.url) }
        return nil
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { if testing { selfTest() } }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = m; a.beginSheetModal(for: window) { _ in done() }
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel"); a.beginSheetModal(for: window) { done($0 == .alertFirstButtonReturn) }
    }
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText t: String?, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (String?) -> Void) {
        let a = NSAlert(), field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24)); a.messageText = m; field.stringValue = t ?? ""; a.accessoryView = field
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel"); a.window.initialFirstResponder = field
        a.beginSheetModal(for: window) { done($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }
    func webView(_ w: WKWebView, runOpenPanelWith o: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) {
        let p = NSOpenPanel(); p.allowsMultipleSelection = o.allowsMultipleSelection; p.canChooseDirectories = o.allowsDirectories
        p.beginSheetModal(for: window) { done($0 == .OK ? p.urls : nil) }
    }
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler done: @escaping (WKPermissionDecision) -> Void) {
        done(f.isMainFrame && o.host == "127.0.0.1" && type == .microphone ? .grant : .deny)  // macOS itself asks the user the first time
    }

    // ---------- saving files from the page
    func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler done: @escaping (URL?) -> Void) {
        let p = NSSavePanel(); p.nameFieldStringValue = name; p.canCreateDirectories = true
        p.beginSheetModal(for: window) { ok in
            guard ok == .OK, let u = p.url else { return done(nil) }
            if FileManager.default.fileExists(atPath: u.path) { try? FileManager.default.trashItem(at: u, resultingItemURL: nil) }  // the panel already asked about replacing it
            self.saved[ObjectIdentifier(d)] = u; done(u)
        }
    }
    func downloadDidFinish(_ d: WKDownload) { if let u = saved.removeValue(forKey: ObjectIdentifier(d)) { NSWorkspace.shared.activateFileViewerSelecting([u]) } }
    func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
        saved[ObjectIdentifier(d)] = nil
        if (e as NSError).code == NSURLErrorCancelled { return }
        let a = NSAlert(); a.messageText = "The file couldn't be saved"; a.informativeText = e.localizedDescription; a.runModal()
    }

    // ---------- "--self-test": start everything, look at the page from the inside, print what's there
    func selfTest() {
        let js = """
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 60 && !document.querySelector("nav"); i++) await wait(200);
        const get = async (p) => (await fetch(p)).json(), info = await get("/api/info"), hub = await get("/api/hub/search?q=qwen3&sort=downloads&format=gguf").catch((e) => ({ error: String(e) }));
        const gh = await get("/api/github"), servers = await get("/api/servers");
        return JSON.stringify({ title: document.title, sidebar: !!document.querySelector("nav"), box: !!document.querySelector("textarea"), connect: document.body.innerText.includes("Connect a model"),
          app: info.servers, engine: info.engine || false, github: gh.installed, voice: info.voice, secure: isSecureContext, mic: !!navigator.mediaDevices?.getUserMedia, chats: !!indexedDB, servers: servers.found.map((f) => f.name),
          models_found: hub.models?.length || 0, hub_error: hub.error || "" });
        """
        web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
            self.quitting = true
            let pid = self.server?.processIdentifier ?? 0
            switch r {
            case .success(let v):
                let text = v as? String ?? "", d = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
                print(text)
                var needed = ["sidebar", "box", "app", "secure", "mic", "chats"]
                #if arch(arm64)
                if FileManager.default.fileExists(atPath: Bundle.main.resourceURL!.appendingPathComponent("app/engine/llama-server").path) { needed.append("engine") }
                #endif
                let good = needed.allSatisfy { d[$0] as? Bool == true } && (d["models_found"] as? Int ?? 0) > 0
                self.stopServer()
                let gone = kill(pid, 0) != 0
                print(good && gone ? "SELF-TEST OK" : "SELF-TEST FAILED\(gone ? "" : ": the inner part kept running")"); exit(good && gone ? 0 : 1)
            case .failure(let e): self.stopServer(); print("SELF-TEST FAILED: \(e)"); exit(1)
            }
        }
    }
}

setvbuf(stdout, nil, _IONBF, 0)
signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared, delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
