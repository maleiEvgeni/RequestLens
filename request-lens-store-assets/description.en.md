# Request Lens — Duplicate Requests

## Short description

Find duplicate requests and HTTP 4xx/5xx errors on selected sites. Compare call stacks and export filtered results to CSV.

## Chrome Web Store description

Why did the cart load twice? Which script called the same API three times? Did a retry follow a server error?

Request Lens helps developers and QA engineers investigate repeated HTTP requests during a page load. Choose the sites you want to inspect, reload a page, then open its history. You can review previous loads without keeping DevTools open.

### Trace repeated calls

Request Lens groups calls by HTTP method, full URL and available request body. Expand a group to see when each call started. For Fetch and XMLHttpRequest, switch between the original call and its repeats to compare available JavaScript functions, source files and line numbers.

### Find errors and check cache usage

Review HTTP 4xx and 5xx responses, including failures that occurred only once. See request counts by resource type and how many resources came from cache. Focus on Fetch and XHR or include other page resources. Choose a capture window of 5, 10, 15 or 30 seconds.

### Share a focused report

Search by URL, method or error code. Narrow the results by time, duplicates or HTTP status, then export the filtered results to CSV. The report includes available full URLs, query parameters, response codes and timing. Call stacks stay in the history view.

### Control what gets recorded

Grant access to the site and API domains you choose. Pause collection at any time. History stays in your Chrome profile, with daily cleanup set to seven days by default. You can change the schedule or delete entries manually.

Query values are hidden in the interface. Copied links and CSV files can include sensitive values, so review them before sharing.

Some cached requests and asynchronous stack frames may be unavailable. Repeated calls can be intentional, especially when an application polls for updates or retries a failed request.

Available in 13 interface languages. No account required.
