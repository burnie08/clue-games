# Final fix report
1. Host hand-off now Geo Clue only (api/room.js get). Test in smoke-ranks-room.js: ntt room, host silent 31 s, player get leaves hostId, host start works. smoke-ntt-multi, smoke-hh pass.
2. CLAUDE.md cost notes: room get = 8 commands (load 5 + ranksFor 3); 4-player 5-min game ~5K + ~6K post-game polling = ~6-12K; home visit ~16 daily + ~13 live.
3. api/board.js readLive uses todayUTC(); smoke-board has a new check (page date +1 day still returns UTC keys).
4. geo-clue.html: liveMine starts null; "Your rank / loading…" or "unavailable" placeholder until Live loads; real 0-pt player sees Tourist. Page tests updated.
5. showLiveFinal names all top-total players ("Ann and Bob win!", names escaped); page test added.
Tests (all exit 0): test-ranks, smoke-ranks-room, smoke-ranks-page, smoke-board (server section passes; page section has the known pre-existing playDaily crash), smoke-multiplayer, smoke-room-games, smoke-live-timer, smoke-chat, smoke-ntt-multi, smoke-hh, smoke-single, smoke-ntt. node --check on extracted geo-clue script OK.
