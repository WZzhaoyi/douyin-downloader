# Douyin Video Downloader

A Tampermonkey userscript to batch download videos, image slideshows, and audio from Douyin (Chinese TikTok) user profiles.

Based on [Douyin User Video Downloader](https://github.com/CaoCuong2404/Douyin-User-Video-Downloader) by CaoCuong2404.

## Features

- **Image Slideshow Support** - Download image slideshow posts (图文) with all images
- **Download All (ZIP)** - One-click download organized by post folders
- **Video/Audio/Image ZIP** - Separate download options for each media type
- **Metadata Export** - Export JSON metadata or TXT links
- **User Handle** - ZIP filenames include the user's Douyin ID

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) browser extension
2. Create a new userscript
3. Copy the contents of `Douyin User Video Downloader-1.8.user.js`
4. Save and enable the script

## Usage

1. Visit any Douyin user profile page (`https://www.douyin.com/user/...`)
2. Click the download icon next to the video count
3. Click "Fetch Videos" to load all posts
4. Select posts and choose a download option

## Download Options

| Option | Description |
|---|---|
| **Download All (ZIP)** | All content organized by post folders + titles.csv |
| **Download Videos (ZIP)** | Only video posts (MP4) |
| **Download Images (ZIP)** | Only image slideshow posts (JPG) |
| **Download Audios (ZIP)** | Audio from all posts (MP3) |
| **Download Metadata (JSON)** | Full metadata export |
| **Download Links (TXT)** | URLs for videos and images |

## ZIP Structure (Download All)

```
douyin_all_{handle}_{timestamp}.zip
├── titles.csv
├── 2024-01-15_postID_title/
│   ├── video.mp4 (or image_1.jpg, image_2.jpg...)
│   └── audio.mp3
└── ...
```

## Notes

- Rate limiting: 1s between API requests, 5 retries on failure
- macOS: Uses STORE compression for Archive Utility compatibility
- File names: Special characters are sanitized for cross-platform compatibility

## License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details or visit [gnu.org/licenses/gpl-3.0](https://www.gnu.org/licenses/gpl-3.0.html).
