# Request Lens

Request Lens is a Chrome extension for finding duplicate HTTP requests and 4xx/5xx errors during a page load. Compare JavaScript call stacks for repeated Fetch and XHR calls, review cached resources, and export the results of a filtered search to CSV.

**Chrome 120+ · Manifest V3 · 13 interface languages**

[User guide](request-lens/README.md) · [Руководство на русском](request-lens/README.ru.md) · [Chrome Web Store copy](request-lens-store-assets/description.en.md)

## Try it locally

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select the [request-lens](request-lens/) directory containing `manifest.json`. The extension runs directly from source.
3. Open a site you want to inspect. Click the extension icon, choose **Add domain and reload**, and grant access. If the API uses a different domain, add it in **Settings** and reload the site.
4. Open **Page load history** and expand a duplicate group. Select **#1** and **#2** to compare the calls when stacks are available.

For example, three identical calls to `GET /api/cart` during one page load produce one group marked **+2**. Compare their start times and source locations to see whether two components called the same endpoint or a retry followed a failed response.

History stays in the current Chrome profile. The interface masks query values. **Copied URLs and CSV exports can contain tokens and personal data.** Review them before sharing.

## Live demo

Open **Live demo** on the website or run the local demo with Node.js from the repository root. No packages are required.

```sh
node request-lens-tests/demo.cjs
```

Open the printed URL in Chrome, then choose **Add domain and reload** in Request Lens. Each scenario starts a fresh page load. Compare the page's network log with **Page load history**. Choose **Fetch / XHR only** to exclude stylesheets and other page assets from the total.

| Scenario | Expected repeats | Expected HTTP errors |
| --- | --- | --- |
| Duplicates & errors | +2 for three calls to `cart.json` | 404, plus 503 locally |
| Duplicates only | +2 | None |
| Errors only | 0 | 404, plus 503 locally |
| No issues | 0 (different query values) | None |

The static [demo](docs/demo.html) requests a missing file for the 404. The local server also returns 503 for shipping. All requests stay on the page's host. Press Ctrl+C to stop the server.

## Repository layout

| Directory | Contents |
| --- | --- |
| [request-lens/](request-lens/) | Extension source, icons, translations and user guides |
| [request-lens-tests/](request-lens-tests/) | Unit tests and Chrome integration scenarios |
| [request-lens-store-assets/](request-lens-store-assets/) | English listing copy and store artwork |
| [docs/](docs/) | Public homepage, demo, support and privacy policy for GitHub Pages |

The extension has no build step or runtime package dependencies. Load only `request-lens/` in Chrome. After editing the source, click **Reload** on the extension card and refresh the site under test.

## Publish the website

The [homepage](docs/index.html), [demo](docs/demo.html) and [privacy policy](docs/privacy.html) use local assets and work under a repository subpath. No build or external scripts are required.

1. Review the privacy policy, version, date and developer contact before publication. Keep the store listing and extension disclosures consistent with the policy.
2. Push the site files to the repository’s `main` branch. In **Settings → Pages**, select **Deploy from a branch**, **main** and **/docs**, then save. See [GitHub’s publishing instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
3. Use the actual public HTTPS address shown by GitHub Pages. Open the following URLs in a signed-out browser to check they work before entering them in the Chrome Web Store dashboard.

| Store field | URL relative to the published site |
| --- | --- |
| Homepage | The site address, including its trailing slash |
| Support | Append `#support` |
| Privacy policy | Append `privacy.html` |

The [Chrome Web Store privacy policy requirements](https://developer.chrome.com/docs/webstore/program-policies/privacy) cover how data is collected, used and shared. Review the [privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) and [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use) for each release.

## Development checks

Run these commands from the repository root with Node.js 22.12 or later. The unit tests cover request grouping, response timing, cache accounting, stack matching, filters, translations and domain setup.

```sh
node --test request-lens-tests/*.test.mjs
```

The browser scenarios use Playwright and an installed copy of Google Chrome. They open temporary browser profiles and write screenshots to the system temporary directory.

```sh
npm install --prefix request-lens-tests --no-save --package-lock=false playwright
node request-lens-tests/browser.cjs
node request-lens-tests/languages.cjs
node request-lens-tests/missed-cleanup.cjs
```

The first scenario serves a local test site. The second checks translations and settings. The third reopens a profile to check that a missed cleanup runs after Chrome restarts.
