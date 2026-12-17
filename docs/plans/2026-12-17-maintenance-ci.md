# Maintenance hotfix CI

Keep the production change limited to removing `/internal/query` and updating the
OCI source label. Repair CI without changing production connector behavior.

- Build and publish images on maintenance-branch pushes. Use the commit and
  branch tags for Docker Hub, preserving `latest` and public npm releases for the
  existing release branches.
- Grant the renamed repository Actions Write access to its existing npm package.
- Return ISO `created` timestamps from the fake V2 list server. Its database keeps
  Unix seconds for filtering; returning those seconds on the wire incorrectly
  exercises V1 timestamp subdivision on an ascending V2 list.
- Replace the Docker no-key `--version` invocation with bounded HTTP health and
  removed-route checks. The image entrypoint starts a server and does not exit for
  `--version`.

Validate with lint/build, the 1,200-object V2 pagination regression, all supported
API versions, and a smoke check of the published ARM64 image. Production rollout
still requires an immutable image pin in third-party-containers.
