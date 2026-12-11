### Changed

- Contact addresses that people give in a report are stored encrypted, the same way as other secrets.

### Fixed

- Bug reports no longer link to other issues through `owner/repo#12` or `GH-12` text. Bare `#12` and `@name` were already neutralized.
- Bug reports are read only for signed-in requests, are capped in size, and are refused when the request comes from another site. Sign-out requests from another site are refused too.
- Bug report screenshots and header images share the image resize limit. When the server is busy, the message says so instead of calling the picture unreadable.
- Gravatar and Libravatar imports accept only the hosts they are meant for.
- Overturning or upholding an appeal and closing its case now save together.
- Account deletion is refused while billing or a custom domain cannot be cleaned up on the provider side. Deleting an account also clears the account's DID from its reports, and data exports include upload scan records.
- Admin review actions refuse malformed image IDs and check rating targets against the image records.
- Changing a profile effect keeps the earlier render when the new one cannot be saved.
- The repository listing shows every page of the image collection.
- Review queue names that are inherited object properties are refused.
