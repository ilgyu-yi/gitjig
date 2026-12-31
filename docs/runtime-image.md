# Prepare an execution image

A project execution image provides tools for isolated project work. You can manage accounts and
settings without an image.

- **Docker is installed.** In `/setup runtime` choose **Set up automatically (recommended)**. Gitjig
  finds your context and image, offers to build the standard image if needed, checks the result and
  asks you to save.
- **Docker is missing or needs preparation.** Choose **Interactive runtime installer**. Select an
  existing backend or prepare Colima on macOS or Linux. Automatic package setup needs a working
  Homebrew installation. Review the named profile and the Colima, Docker and Buildx package actions
  before starting.
- **You need a custom image.** [Locate the installed recipe](#locate-the-recipe) and
  [build it explicitly](#build-explicitly).

Select the context for your running backend. The `default` context can point to a socket without a
running engine. With a Claude bridge active, setup still uses your original home for Docker
configuration and Colima profiles.

## Choose an image with the setup editor

If your backend is already running, stage its trusted Docker executable, configuration directory and
context, then choose **Prepare an execution image**. Review the route and select **Build execution
image**. gitjig checks the selected Docker connection before sending a build command. If that check
fails, the terminal shows the original diagnostic and keeps your settings so you can retry or choose
another context.

Logs and elapsed time remain visible; Escape cancels local execution. Successful builds stage the
immutable image ID automatically. Choose **Review and save runtime**, then **Save and apply
runtime** to use the selection for subsequent operations without restarting. Existing operations
keep their captured runtime. A failed/cancelled build does not replace the staged image.

Packages, a started VM or daemon-side build state may remain after cancellation; local cancellation
does not certify rollback of those effects.

The application installer offers the same interactive preparation, and the shipped
`runtime/setup.mjs` is a standalone terminal entry. See [Installation](installation.md). The manual
instructions below are for custom recipes and advanced use; ordinary preparation does not require
copying these commands.

### Review build inputs and side effects

Image preparation uses the selected Docker context and a separate build directory containing only
the recipe assets. Files left in another context or your project are not build inputs. The selected
context's configuration and TLS files must still be trusted and unchanged while the build runs.
Creating an image does not capture or validate your project; project capture is checked when you
start applicable work.

The runtime editor offers **Prepare an execution image** first once the Docker route is staged and
the image is empty. Backing out of its review or confirmation offers existing-image selection.
**Choose existing runtime image** includes untagged final images from Docker’s dangling-image list
and leaves out intermediate build layers.

You can select a final built image by its full immutable ID or enter an exact ID in the runtime
fields. Images with the current recipe’s Docker label appear first as **Recipe marker**. If none are
marked, choose **Prepare an execution image** from the picker or select a known older or custom
gitjig image.

If there are no images, choose **Prepare an execution image** to review a build using the Docker
connection you just checked. Back keeps your draft as it was. Docker images can inherit labels.
Discovery checks neither the helper nor your project tools. If the file helper fails before a
request is sent, open `/error` and choose **Choose or prepare an execution image**. The runtime
editor recommends image selection. Apply the replacement, review the original request and choose
whether to retry.

The distributed `runtime` directory contains a self-contained recipe: `Dockerfile`,
`Dockerfile.dockerignore` and `io-helper.mjs`. The recipe installs Node, Git, curl, util-linux and
certificates. For Debian-packaged compilers, interpreters and test tools, choose **Extra image
packages** in the runtime editor and enter package names before building. No recipe editing is
needed for that path.

Other project-specific tools can still be added to your copy. Preserve `/usr/local/bin/node`,
`/opt/gitjig/io-helper.mjs` and the required tools; do not copy project credentials or application
state into the image.

## Locate the recipe

Images built with I/O helper version 2 check the opened file or directory before reading, writing,
or creating an entry. Rebuild the recipe and select its new immutable image ID to get this behavior
in an existing installation. The image label `io.gitjig.runtime.io-version` identifies the helper
version.

| Installation | Recipe directory |
| --- | --- |
| Global npm installation | Run `npm root --global` with the installation's prefix, then append `/gitjig/runtime`. For a custom prefix, use `npm root --global --prefix /absolute/prefix`. |
| Source checkout | `/absolute/gitjig/runtime` |
| Prepared offline bundle | `/absolute/bundle/payload/runtime` from the selected bundle |

Use the recipe from the version you intend to run. Copy its three files to a new dedicated context
outside projects and application state. Do not build with your home directory or project as the
context. The recipe-specific ignore file excludes everything except those three files. If your
customization needs additional files, explicitly allow only those files; do not remove the exclusion
rule.

## Build explicitly

The following is an owner-operated build, separate from saving gitjig settings. Replace the recipe,
executable, configuration and context values. It may download the pinned base image and
package-manager dependencies, and writes an image into the selected engine. An offline gitjig bundle
does not make this image build offline. The base digest is pinned; apt package versions are not
pinned, so separate builds need not produce identical bytes.

```sh
gitjig_recipe="/absolute/selected/runtime"
gitjig_docker="/absolute/trusted/docker"
gitjig_docker_config="/absolute/docker-config"
gitjig_docker_context="explicit-context"
gitjig_image_work=$(mktemp -d /tmp/gitjig-image.XXXXXX)
gitjig_image_context="$gitjig_image_work/context"
gitjig_image_id="$gitjig_image_work/image-id"
mkdir "$gitjig_image_context"
cp "$gitjig_recipe/Dockerfile" "$gitjig_recipe/Dockerfile.dockerignore" \
  "$gitjig_recipe/io-helper.mjs" "$gitjig_image_context/"
```

### Customize the image and save its ID

If necessary, edit the copied Dockerfile to install your project tools before its `USER node` line.
Keep the original distributed recipe unchanged. Use a fresh image-ID file for each attempt; do not
use a stale file after a failed build:

```sh
if test ! -e "$gitjig_image_id" && \
  "$gitjig_docker" --config "$gitjig_docker_config" \
  --context "$gitjig_docker_context" build \
  --file "$gitjig_image_context/Dockerfile" \
  --iidfile "$gitjig_image_id" "$gitjig_image_context"; then
  cat "$gitjig_image_id"
else
  printf '%s\n' 'No image selected. Resolve the build failure and retry with a fresh image-ID file.' >&2
fi
```

After successful build, the file reports an immutable `sha256:` image ID. Open `/setup runtime` and
enter the same trusted Docker executable, explicit context and configuration directory, plus that
exact ID. Review the selection and choose **Save and apply runtime**; subsequent operations use it
without restarting. A subsequent build does not update saved selection automatically. Never replace
the ID with a mutable tag such as `latest`.

The build recipe is not sandbox certification. The selected backend must still enforce the
[execution restrictions](requirements.md#execution-backend), and its shared paths must cover your
registered project and gitjig's private execution paths. An image with missing tools or an
incompatible backend can fail its first applicable check.

Keep the original work and follow its reported recovery; a successful image build alone grants no
model, workflow or repository authority. The host may run a different architecture from the backend;
do not force a Docker platform without confirming your selected backend and project tools support
it.
