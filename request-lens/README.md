# Request Lens user guide

[Руководство на русском](README.ru.md) · [Project overview](../README.md)

Request Lens groups repeated requests within a single page load and records HTTP errors, including errors from requests that ran only once. You can close DevTools and review the results later in **Page load history**.

## Start a capture

1. For a local installation, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the folder containing this guide and `manifest.json`. Chrome 120 or later is required.
2. Visit the page you want to inspect. Save any unfinished work before reloading it.
3. Open Request Lens and choose **Add domain and reload**. Approve access for the site.
4. If the site calls a separate API, open **Settings** and add both hosts under **Site and API domains**. Click **Save**, approve any additional access, and reload the page.

For example, a storefront and its API could use these two entries.

```text
shop.example.com
api.example.com
```

Separate entries with commas or line breaks. An exact hostname covers that host. Use `*.example.com` to include the root domain and all its subdomains. Access covers HTTP and HTTPS on all ports. Pasting a URL uses its hostname.

Choose **Fetch / XHR only** to focus on API calls or **All resources** to include scripts, images, stylesheets and other resources. The capture window starts at navigation and lasts 15 seconds by default. You can choose 5, 10, 15 or 30 seconds.

Each reload creates a separate entry. When a single-page app changes the URL of the same document during capture, Request Lens updates the existing entry and keeps its original start time.

## Investigate a duplicate

Open **Page load history**, select a load and expand a group under repeated requests. The badge shows calls beyond the first. Four matching calls give **+3**. The timestamps show milliseconds since the load began.

Request Lens compares the HTTP method, the complete URL including query order, and the request body available to Chrome. Headers are excluded. For example, `/items?page=1` and `/items?page=2` remain separate even though the interface masks both values. The short fingerprint helps distinguish similar rows.

For parsed forms, the extension sorts fields by name before comparison. Raw bodies are compared by their bytes, so formatting differences in JSON matter. An absent body is treated as empty. A body read error, a file reference without bytes, or a raw body over 2 MiB excludes the request from duplicate counting.

### Compare call stacks

For Fetch and XMLHttpRequest, select a numbered time such as **#1** or **#2** to view the available function names, files, lines and columns. Hover over a file to see its source address with the query and fragment removed.

During capture, Request Lens temporarily wraps Fetch and XMLHttpRequest in the selected page’s main window. It pairs stacks with observed requests by document, method, URL fingerprint, time and order. Concurrent calls to the same endpoint can arrive out of order. Page scripts can affect the stack, and some asynchronous frames may be missing. Treat the stack as a debugging aid.

Capture is limited to the first 500 instrumented calls per page and up to 25 frames per call, with an overall size limit. Each group shows up to 100 start times. Only duplicate groups retain stacks. Older entries and requests without stacks still show available timings.

## Read the totals and errors

- **Requests** counts eligible calls, including repeats. **Unique** counts distinct groups. The duplicate rate is the number of repeats divided by the request count.
- **From cache** is part of the total. It combines disk cache hits reported by Chrome with additional cached assets detected through Resource Timing in **All resources** mode. Hover over a resource type for its cache count.
- **HTTP errors** lists responses with status codes 400–599. A request that starts within the capture window may receive its status later. In **All resources** mode the log can also include the main document and visible OPTIONS requests. Failures with no HTTP status, such as DNS errors, have no entry in this log.

The extension focuses on top-level pages and requests to permitted domains initiated by the page origin. Duplicate counts exclude document navigation, subframes, OPTIONS and additional steps in a redirect chain. Chrome may omit some cached or service worker activity. A repeat can be intentional polling or a retry. The counts alone cannot establish how many requests reached the server.

## Search and export

Search by visible page or request URL, HTTP method, or an exact error code such as `503`. Combine the search with a load filter and a local time range. Quick ranges include the last 5 minutes, the last 24 hours, today and yesterday. Time filters use the start of the page load.

**Export CSV** includes all matching results across pages. A match on the page URL includes its eligible calls. A match on an individual request limits the results to matching calls. A combined duplicates and 5xx filter finds loads with both conditions and exports matching errors, even if a different request caused the duplicate.

| CSV fields | Meaning |
| --- | --- |
| `load_id`, `load_time`, `requests`, `repeats` | Load identifier, start time with local UTC offset and whole-load totals |
| `kind` | `duplicate`, `error`, `duplicate_error`, or `page` for a load with no matching call rows |
| `page_url`, `request_url`, `page_query`, `request_query` | Available full addresses and query strings |
| `page_status`, `http_status` | HTTP response codes for the document and request |
| `method`, `resource_type`, `initiator` | Method, resource category and initiating origin when available |
| `group_calls`, `call_number`, `start_ms` | Group size, call position and start offset in milliseconds |
| `response_time`, `duration_ms` | Time the HTTP status was observed and elapsed time from request start to that event |

A failed duplicate appears once as `duplicate_error`. Missing timing or status values stay blank. The CSV uses UTF-8 with a BOM. Call stacks are available in the history view only.

## Privacy, permissions and cleanup

Request Lens stores settings and history in the current Chrome profile. It uses `activeTab` to identify the current site, optional site access and `webRequest` to observe requests, `scripting` for page and resource information, `storage` for settings and session state, and `alarms` for cleanup. Chrome internal pages and incognito browsing are excluded.

History can contain hosts, paths, query names, fingerprints, timing, status codes and stack locations. Request bodies are processed for comparison. Headers, cookies and request or response bodies are never written to history.

The interface masks query values. When the full address differs from the displayed one, Request Lens stores an encrypted copy for pages, duplicate groups and HTTP errors. The key stays in the same profile. **Review copied URLs and exports before sharing them.** Paths and query values can contain personal data or credentials. Clearing history leaves downloaded CSV files in place.

Daily cleanup runs at 03:00 local time by default and removes entries older than seven days. If Chrome is closed, missed cleanup runs at the next startup. Change the retention period and time in **Settings**. **Delete entry** removes one load. **Clear history** removes all loads across all domains, including filtered-out entries. **Pause on all sites** stops collection and keeps the existing history.

## Language and settings

The interface follows Chrome’s language by default, with English as the fallback. You can choose English, German, Spanish, French, Italian, Polish, Brazilian Portuguese, Russian, Ukrainian, Simplified Chinese, Traditional Chinese, Japanese or Korean.

The action buttons stay visible while the settings fields scroll. If you close a changed form with **×**, **Cancel** or **Esc**, choose **Save**, **Don’t save** or **Cancel** to keep editing.
