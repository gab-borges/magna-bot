# Magna Games - Privacy Policy

Effective: December 15, 2026

Magna Games is a free, non-commercial Discord Activity made by a hobbyist
for a small group of friends. It is maintained in the public repository
[gab-borges/magna-bot](https://github.com/gab-borges/magna-bot). This policy
describes what the Activity does with your data.

## What we receive

When you open the Activity, Discord asks you to authorize the `identify` scope.
With it, our server receives:

- your Discord user ID, username or display name, and avatar;
- a temporary access token, used once to confirm who you are.

Our server also asks Discord which server the Activity was launched in and who
is participating in it, so that only people in that Activity join the room.

The server receives your connection's response time, which is visible to
other players. In TimeGuessr it receives your location and year guesses.
In Infiltrado it assigns private words, tracks turns and receives your vote.
In Tribunal da WG it assigns private role cards, tracks trial stages and
receives secret jury votes. Players see who voted and the final totals.
Individual choices stay private. In Codenames it assigns teams and roles,
shows each captain only their own team's targets and receives clues, clicks and
team choices. Your clicks are visible to your own team. Clues, team choices and
targets are shown to everyone at the end of each round. In Quem disse isso?
it receives the cards players suggest: the text of a chat message, who wrote it
and what came next, as typed by the player who suggests the card. It also
receives approvals and refusals, guesses, hint requests and reactions. Until a
card is played, only its sender and the people quoted in it can see it.

With optional Discord search enabled, the host can request a selection from
the server's text channels readable by the whole server, or from the channels
the server's configuration names. Any member's messages in those channels can be
quoted, whether or not they are playing. The Activity bot uses Discord search
with channel filters and can fetch the original message of a reply. During each
round it also fetches up to 15 messages around the quote, from the same
channel, and shows part of that conversation as the round goes on. The display
names and avatars shown come from those messages.
It checks text, dates, pins, replies and reactions locally. The host cannot
preview the results. There is no continuous monitoring or external AI service.
Guesses stay private until the reveal. Audio settings for the games stay in
your browser's local storage. The Activity does not record or process voice chat.

## How we use it

Only to run the game: to show you to the other players in the same room, to
score your guesses and to show the scoreboard. We do not sell or share your
data, show ads, use analytics or tracking, or set cookies.

## What we keep, and for how long

- **Rooms, players, words, votes, guesses and scores** are kept only in the server's memory.
  They are discarded about two minutes after everyone leaves a room, or when the
  server restarts. A session lasts at most two hours.
- **Quem disse isso? deck:** for each Discord server, the server stores the
  cards players suggest, who suggested each one, who is quoted and who
  approved it, how often it was answered right or wrong and its reactions, and
  which players have already seen its answer. So that cards can name people, it
  also stores the user ID, display name and avatar of everyone who opens the
  game in that server. This data stays until the card is deleted. A quoted
  person can refuse a card or withdraw their approval at any time, which takes
  it out of play, and its sender can delete it.
- **Discord search in Quem disse isso?** The selection, including the names,
  avatars and conversations it found, is held in memory for up to five minutes
  in the lobby and for the match if started. Returning to the lobby clears the
  selection. Anyone can withdraw a card during play. Edits and deletions on Discord do not update an existing selection.
  The deck keeps up to 400 hashed message IDs per server to prevent repeats.
  It does not save the text of search results.
- **Access tokens** are used to verify your identity and are not stored.
- **Photo history:** to avoid repeating photos, the server keeps a list of the
  photos already shown in each Discord server, identified by the Discord server
  ID. It contains no information about players.
- The server does not keep request logs. Error logs may contain technical
  details, not player data.

## Third parties

- **Discord** provides the platform, the sign-in and your avatar image, under
  [Discord's Privacy Policy](https://discord.com/privacy).
- **Photos** come from [TimeGuessr](https://timeguessr.com). Our server
  downloads them and relays them to players, so your device does not contact
  TimeGuessr.
- **Street maps** come from [OpenStreetMap](https://www.openstreetmap.org/copyright).
  When you zoom in, our server requests images for the visible map area. The
  provider receives the tile coordinates, the server IP and the app origin,
  without player IDs, pins or guesses. Players share a limited in-memory
  cache of map images. See the [OSMF Privacy Policy](https://osmfoundation.org/wiki/Privacy_Policy).
- **Hosting:** the server is privately run and is reached through
  [Cloudflare](https://www.cloudflare.com/privacypolicy/), which relays
  encrypted connections to it.

## Your choices

You can stop using the Activity at any time and revoke its access in Discord
under **User Settings > Authorized Apps**. Apart from the Quem disse isso?
deck described above, we keep no personal data after a session ends. To remove
your name and every card that quotes you from a deck, or for any other
question or request, open an issue at
[github.com/gab-borges/magna-bot/issues](https://github.com/gab-borges/magna-bot/issues).

## Changes

Changes to this policy are published in this file. The history is in the
repository.
