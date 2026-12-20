# Owner decisions and external dependencies

| Decision | Evidence | State |
|---|---|---|
| Public FAQ and comparison release | [PR #3](https://github.com/Mayne0963/otw-chi/pull/3) passed guest Preview checks. | Separate production approval pending. |
| OTW Neon staging | Requested project has no schema-only branch. Legacy web-access role blocked creation. | Select safe in-project repair or authorize an alternative. |
| Membership sales, dispatch and transportation | Production checkout is unavailable. Audit checks did not initiate live operations. | Explicit authorization required for activation. |
| Membership benefit changes | Existing terms remain the baseline. | Approve material changes only with economic evidence. |
| Partner and commercial requirements | Private operating records and complete prior business specifications were unavailable. | Confirm authoritative materials when needed for acceptance. |

The earlier OTW schema-only staging dependency is resolved through a new empty database on the existing nonproduction branch, with a dedicated restricted runtime role. Existing customer tables were not used. An owner decision about the legacy role is no longer required to progress these synthetic database tests.
