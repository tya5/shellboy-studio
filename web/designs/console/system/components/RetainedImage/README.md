# RetainedImage

Owns the native image attempt and last shown source for one mounted, authorized local image occurrence. Use for saved attachments and local Markdown images, not for device picks or external HTTPS Markdown. Callers key it by owner, Thread and source and pass a read only while eligible. Callers keep their existing markup, lazy loading and caption copy.

An image that emitted `load` keeps the same element and source for its mounted occurrence. Before that, a native `error` shows the existing unavailable fallback for that source and connection generation, until an eligible accepted change or reconnect allows another native attempt. No status inference, diagnostic request, timer, shared byte cache or UI polling.
