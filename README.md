# SlopRally tracks

A collection of tracks for [SlopRally](https://play.sloprally.workers.dev). Anyone can race on them: in the game, open Race, "Get more tracks", "Add a repository", and type this repository's `owner/name`.

## Share your own tracks

1. Open [SlopRally/tracks-template](https://github.com/SlopRally/tracks-template), press "Use this template" and create a **public** repository.
2. Edit `sloprally.json`: the name and description of your collection.
3. In the game's track editor, open your track and choose Download, "Finished track (.trk)".
4. On GitHub, open the `tracks` folder and choose "Add file", "Upload files". The file name is the track's name in the game.

A minute later the Action "Update the track list" has written `index.json`, and the game can see the track. If the Action fails, its page says which file has a problem and why. Do not edit `index.json` or `tools` yourself.

To group tracks, put them in folders inside `tracks`, such as `tracks/City/Long Pier.trk`: the folder's name is the heading in the game. Tracks outside a folder come first, then the folders by name (start the names with numbers for another order). There can be no folders inside a group.

To change a track, upload the new file under the same name in the same folder. Players are offered the new version, and lap times start again on it. A file with another name or in another folder is another track.

You can link straight to your collection: `https://play.sloprally.workers.dev/?tracks=owner/name`.

## Rights

Share only tracks that you made or are allowed to share. Do not upload the tracks that came with GeneRally. Say in this file, or in a `LICENSE` file, what others may do with your tracks.
