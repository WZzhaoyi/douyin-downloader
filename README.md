# Douyin Video Downloader

A Tampermonkey userscript to download videos, image slideshows, and audio from Douyin (Chinese TikTok).

Based on [Douyin User Video Downloader](https://github.com/CaoCuong2404/Douyin-User-Video-Downloader) by CaoCuong2404.

## Installation

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension
2. Create a new userscript
3. Copy the contents of `Douyin User Video Downloader.user.js`
4. Save and enable the script

## Usage

**User profile page** — batch download a creator's posts:

1. Open any Douyin user profile
2. Click the download icon next to the video count
3. Click "Fetch Videos" to load all posts
4. Select posts and choose a download option

**Recommend / Follow feed** — download while browsing:

1. Open the recommend or follow page
2. Click the collect button on a video, or press `D`
3. Repeat to build a list, then open the list and download

## Download Options

| Option | Description |
|---|---|
| **Download All (ZIP)** | All content organized by post folders |
| **Download Videos (ZIP)** | Video posts only (MP4) |
| **Download Images (ZIP)** | Image slideshow posts only (JPG) |
| **Download Audios (ZIP)** | Audio from all posts (MP3) |
| **Download Metadata (JSON)** | Full metadata export |
| **Download Links (TXT)** | Media URLs |

## License

[GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html)
