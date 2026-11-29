"""Print what Twitch currently shows for a channel, as JSON: live or not, the category (game) and the profile picture address.

Uses the bundled yt-dlp's own public Twitch queries: no account, key or extra service.
The category is only a suggestion; the owner confirms the game in the app.
"""
import json
import re
import sys

from yt_dlp import YoutubeDL


def main():
    channel = sys.argv[1] if len(sys.argv) == 2 else ''
    if not re.fullmatch(r'[a-z0-9_]{1,25}', channel):
        return 2
    with YoutubeDL({'quiet': True, 'no_warnings': True, 'socket_timeout': 15, 'retries': 1}) as ydl:
        extractor = ydl.get_info_extractor('TwitchStream')
        result = extractor._download_gql(channel, [{
            'operationName': 'StreamMetadata',
            'variables': {'channelLogin': channel, 'includeIsDJ': True},
        }, {
            'operationName': 'ComscoreStreamingQuery',
            'variables': {'channel': channel, 'clipSlug': '', 'isClip': False, 'isLive': True,
                          'isVodOrCollection': False, 'vodID': ''},
        }], 'Reading the channel status')
    profile = ((result[0] or {}).get('data') or {}).get('user') or {}
    user = ((result[1] or {}).get('data') or {}).get('user') or {}
    stream = user.get('stream') or profile.get('stream')
    game = ((user.get('stream') or {}).get('game') or {}).get('name')
    avatar = profile.get('profileImageURL')
    print(json.dumps({
        'live': bool(stream),
        'game': game if isinstance(game, str) else '',
        'avatar': avatar if isinstance(avatar, str) else '',
        'name': user.get('displayName') if isinstance(user.get('displayName'), str) else '',
    }))
    return 0


if __name__ == '__main__':
    sys.exit(main())
