# Delivering an installer to him

How a build gets from a passing gate into his hands, and the traps found the
hard way.

## Never publish the release

The installer has the TMDB key baked inside it. A published release asset is
readable by anyone, so the gate build stays on a DRAFT release and the file
travels by an anyone-with-link page instead. He has said those links stay alive,
so they are not to be deleted on our own initiative.

## The share page, not just the upload

A Gofile guest account's root folder is private by default, and a folder page
inherits that. Uploading both exes into one folder produced a page that answered
"This content is not publicly accessible" even though the upload API returned
`status: ok` with a `downloadPage`. One file per page is the shape that works:
upload with no `folderId`, so each file gets its own content page.

A share link is not delivered until an anonymous visitor has rendered it. Open it
in the browser, see the public badge and a Download button, and keep the
screenshot. The upload API's `downloadPage` is not evidence that the page works.

## Check the bytes, every time

- The asset downloaded from the draft must hash to the sha256 the gate run
  printed, and be the same byte count.
- The host's own md5 of the file it received must equal the local md5. That is
  what rules out a truncated or re-encoded upload.
- Report the name, the byte size and the sha256 with the link.

## It expires

A guest upload is deleted after a period of inactivity. The link is good for the
day it is sent, not forever. A build he is meant to keep needs a home that does
not rot.
