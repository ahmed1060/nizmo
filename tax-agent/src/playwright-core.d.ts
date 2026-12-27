/**
 * As much of playwright-core as the agent uses. The package is installed in
 * this folder alone, where the program is built, so the website's own type
 * check and build don't need it.
 */
declare module "playwright-core" {
    export interface APIResponse { ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }
    export interface Request { url(): string; method(): string; postData(): string | null }
    export interface Response { url(): string; ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string>; request(): Request }
    export interface Route {
        request(): Request
        continue(): Promise<void>
        abort(code?: string): Promise<void>
        fetch(options?: { url?: string; timeout?: number }): Promise<APIResponse>
        fulfill(options: { response: APIResponse }): Promise<void>
    }
    export interface Locator {
        first(): Locator
        or(other: Locator): Locator
        count(): Promise<number>
        isVisible(): Promise<boolean>
        evaluateAll<T>(read: (all: Element[]) => T): Promise<T>
        click(options?: { timeout?: number }): Promise<void>
        waitFor(options?: { timeout?: number }): Promise<void>
        innerText(options?: { timeout?: number }): Promise<string>
        getAttribute(name: string, options?: { timeout?: number }): Promise<string | null>
    }
    export interface Page {
        goto(url: string, options?: { waitUntil?: "domcontentloaded" }): Promise<Response | null>
        reload(options?: { waitUntil?: "domcontentloaded" }): Promise<Response | null>
        url(): string
        fill(selector: string, value: string): Promise<void>
        click(selector: string): Promise<void>
        locator(selector: string): Locator
        route(url: (url: URL) => boolean, handler: (route: Route) => Promise<void>): Promise<unknown>
        unroute(url: (url: URL) => boolean): Promise<void>
        on(event: "response", listener: (response: Response) => void): unknown
        waitForResponse(matches: (response: Response) => boolean, options?: { timeout?: number }): Promise<Response>
        waitForURL(url: (url: URL) => boolean, options?: { timeout?: number; waitUntil?: "domcontentloaded" }): Promise<void>
        waitForLoadState(state: "networkidle", options?: { timeout?: number }): Promise<void>
        waitForTimeout(ms: number): Promise<void>
        setDefaultTimeout(ms: number): void
    }
    export interface BrowserContext {
        newPage(): Promise<Page>
        request: { get(url: string, options?: { timeout?: number; maxRedirects?: number }): Promise<APIResponse> }
        route(url: (url: URL) => boolean, handler: (route: Route) => Promise<void>): Promise<unknown>
        close(): Promise<void>
    }
    export interface Browser {
        newContext(options?: { locale?: string; acceptDownloads?: boolean }): Promise<BrowserContext>
        isConnected(): boolean
        close(): Promise<void>
    }
    export const chromium: { launch(options: { channel?: string; executablePath?: string; headless?: boolean; chromiumSandbox?: boolean }): Promise<Browser> }
}
