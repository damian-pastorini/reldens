# Loading Screen Configuration

The loading screen is shown every time the player enters a room for the first time in the session, while its map and
assets are downloaded. It has an optional background image, a progress bar, a title over the bar, the percent on the
bar and the name of the last loaded asset under it.

## Where To Change It

Every option is a row of the `config` table with the scope `client` and the rest of the name as its path:
`client/ui/loading/show` is the scope `client` and the path `ui/loading/show`. Edit them in the administration panel,
section Settings, Config, searching the path `ui/loading`. The values are sent to the player on the login, so a saved
change is shown on the next login, the client does not need to be built again.

The general, background image and bar options use the default value listed here when their row does not exist. The
texts style options need their row, all of them are created by the installer.

## Options

General:

- `client/ui/loading/show` - boolean, default `1`. With `0` the rooms load without any loading screen.

Background image:

- `client/ui/loading/backgroundImage` - text, empty by default (no image). The URL of the image shown behind the bar,
  for example `/assets/web/loading-background.jpg`.

Bar:

- `client/ui/loading/barColor` - color, default `#ffffff`. The loaded part of the bar.
- `client/ui/loading/barBackgroundColor` - color, default `#222222`. The part of the bar still to be loaded.
- `client/ui/loading/barWidthPercent` - number, default `50`. The bar width as a percent of the game width.
- `client/ui/loading/barHeight` - number, default `50`. The bar height in pixels. The title and the asset name are
  placed at this same distance over and under the center of the bar.

Texts style:

- `client/ui/loading/font` - the font family of every text, default `Verdana, Geneva, sans-serif`.
- `client/ui/loading/fontSize` - the title size, default `20px`.
- `client/ui/loading/loadingColor` - the title color, default `#ffffff`.
- `client/ui/loading/assetsSize` - the size of the percent and the asset name, default `18px`.
- `client/ui/loading/percentColor` - the percent color, default `#666666`.
- `client/ui/loading/assetsColor` - the asset name color, default `#ffffff`.
- `client/ui/loading/showAssets` - boolean, default `1`. With `0` the asset name is not shown.

The colors use the `#rrggbb` format.

## Set A Background Image

1. Save the image in the project theme, `theme/<project-theme>/assets/web/loading-background.jpg`.
2. Copy the theme assets into the published folder, the only one the browser reads:
   `npm exec -- reldens copyAssetsToDist <project-theme>` (see `.claude/server-client-build-and-assets.md`).
3. Set `client/ui/loading/backgroundImage` to `/assets/web/loading-background.jpg`.
4. Login again.

The image always covers the whole game area, centered and keeping its proportions, so the sides or the top and bottom
are cropped when its proportions are not the ones of the game area: keep the important part of the picture at the
center. It is the first file downloaded and it is kept for the next rooms, so a small file shows it sooner. An image
that can not be loaded is ignored, the bar and the texts are still shown.

The game area is never bigger than `client/gameEngine/scale/max/width` and `client/gameEngine/scale/max/height` (1280 by
1280 pixels by default). On a bigger window the image ends where the game area ends and the page styles are seen at its
sides, raise both values to use the whole window.

## Change The Texts

The texts are snippets, so each language has its own:

- `game.loading.title` - default `Loading...`
- `game.loading.asset` - default `Loading %assetKey`, where `%assetKey` is replaced by the name of the asset.

Create a snippet with that key and the locale in the administration panel, section Translations, Snippets. The stored
snippet replaces the default text of `lib/game/client/snippets/en_US.js`.

## How It Works

- `ScenePreloader` (`lib/game/client/scene-preloader.js`) creates the loading screen in `showLoadingProgressBar()`,
  called by `preload()` before any room asset is requested, so the background image is the first one.
- `fitLoadingToScreen()` places the bar, the texts and the image for the current game size. It runs when the loading
  screen is created, when the image is loaded and on every resize of the game until the load ends.
- `onLoadComplete()` removes the elements and the listeners of the loading screen.
- `GameManager.initEngine()` (`lib/game/client/game-manager.js`) creates the game engine while its container is still
  hidden, when the container has no size. Once the container is visible it measures it again
  (`scale.getParentBounds()` and `scale.refresh()`), so the first frame the player sees has the final size.
- The client plugins can add their own elements to the preloader scene on the `reldens.beforePreload` event. Every
  element of the scene is removed when the load ends.
