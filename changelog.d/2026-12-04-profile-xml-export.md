### Added
- XML download of a public profile. Add `.xml` to the id (`/profile/{id}.xml`) or send `format=xml`. It carries the same public fields as the JSON, Markdown, and vCard downloads and follows the same hidden-section, hidden-wallet, and hidden-profile rules. PHP serialized and JSONP downloads are not offered, because they carry security cost and are legacy formats.
