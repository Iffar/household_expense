// The app moved to app/. Invite links made before the move (?h=...) still point to the root, so they go on to it.
if (new URLSearchParams(location.search).has('h')) location.replace('app/' + location.search + location.hash);
