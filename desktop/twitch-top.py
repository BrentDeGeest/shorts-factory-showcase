"""Print what is popular on Twitch right now, as JSON, for choosing streamers to clip.

  twitch-top.py categories        -> the most watched categories
  twitch-top.py streams <name>    -> the top 5 live English streams in that category
  twitch-top.py streams <name> N  -> the top N (1-20) instead

Uses the bundled yt-dlp's public Twitch client: no account, key or extra service. The category name is passed as a
GraphQL variable, never pasted into the query text.
"""
import json
import re
import sys

from yt_dlp import YoutubeDL

CATEGORIES = 'query { games(first: 12) { edges { node { displayName name } } } }'
STREAMS = ('query($name: String!, $first: Int!) { game(name: $name) { displayName streams(first: $first, options: {languages: ["EN"]}) '
           '{ edges { node { viewersCount title broadcaster { login displayName } } } } } }')


def ask(query, variables=None):
    with YoutubeDL({'quiet': True, 'no_warnings': True, 'socket_timeout': 15, 'retries': 1}) as ydl:
        ie = ydl.get_info_extractor('TwitchStream')
        return ie._download_json('https://gql.twitch.tv/gql', None, 'Reading Twitch', data=json.dumps(
            {'query': query, 'variables': variables or {}}).encode(), headers={
            'Content-Type': 'text/plain;charset=UTF-8', 'Client-ID': ie._CLIENT_ID})


def text(value, limit):
    return re.sub(r'[\x00-\x1f]', ' ', value)[:limit] if isinstance(value, str) else ''


def main():
    if sys.argv[1:] == ['categories']:
        edges = (((ask(CATEGORIES).get('data') or {}).get('games') or {}).get('edges') or [])
        out = [text((e.get('node') or {}).get('displayName') or (e.get('node') or {}).get('name'), 80) for e in edges]
        print(json.dumps([c for c in out if c]))
        return 0
    args, first = sys.argv[1:], 5
    if len(args) == 3 and re.fullmatch(r'[0-9]{1,2}', args[2]) and 1 <= int(args[2]) <= 20:
        args, first = args[:2], int(args[2])
    if len(args) == 2 and args[0] == 'streams' and 0 < len(args[1]) <= 80 and not re.search(r'[\x00-\x1f]', args[1]):
        game = ((ask(STREAMS, {'name': args[1], 'first': first}).get('data') or {}).get('game') or {})
        out = []
        for edge in ((game.get('streams') or {}).get('edges') or []):
            node = edge.get('node') or {}
            login = text((node.get('broadcaster') or {}).get('login'), 25)
            if not re.fullmatch(r'[a-z0-9_]{1,25}', login):
                continue
            viewers = node.get('viewersCount')
            out.append({'login': login, 'name': text((node.get('broadcaster') or {}).get('displayName'), 40) or login,
                        'viewers': viewers if isinstance(viewers, int) else 0, 'title': text(node.get('title'), 140)})
        print(json.dumps(out))
        return 0
    return 2


if __name__ == '__main__':
    sys.exit(main())
