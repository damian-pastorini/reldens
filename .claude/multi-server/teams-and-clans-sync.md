# Multiple Servers - Teams and Clans Sync

Back to the [overview](overview.md). The requests are described in [Signed requests](signed-requests.md).

The teams plugin (`lib/teams/server/plugin.js`) creates `TeamCrossServerStateSync` (route `/reldens-teams-sync`) and
`ClanCrossServerStateSync` (route `/reldens-clans-sync`), both based on `GroupCrossServerStateSync`, and registers
their routes on `reldens.serverBeforeListen`. With no other server in `client/rooms/servers` nothing is sent.

## Local and remote members

`SharedModifiersGroup` (base of `Team` and `Clan`) keeps two member lists:

- `players` / `clients`: the members playing on this server; only they get the group modifiers here.
- `remotePlayers`: the members playing on other servers, as `{serverUrl, data}` (the mapped shared properties, no
  client, no modifiers).
- `unansweredServersUrls`: the servers that did not answer the last group update.

`GroupCrossServerStateSync.fetchGroupServersUrls(group)` lists the group servers: every other server for the clans, the
servers of the remote members plus the unanswered servers for the teams, never this server itself, which a team copy
created by its own arriving owner lists as the owner server.

A member joining on this server (`Team.join()`) stops being remote. A received entry is accepted only for a positive
integer player ID that is not local, a server URL of the configured other servers and a membership not removed here
(`GroupCrossServerStateSync.isRemoteEntry()`).

Every membership has its own ID, sent as `membershipId` in every member entry (updates, answers, arrivals) and kept
in `membershipIds` for the local members: a team member gets a new random one
(`TeamsConst.SYNC.MEMBERSHIP_ID_LENGTH` characters) on each accepted invite (`TeamJoin`, the owner when the team is
created) and keeps it through its scene changes (the changing room record) and its moves between servers (the remote
entry, the arrival and its pending record); a clan member uses its stored `clan_members` row ID. A member removed
here, remote or local (`GroupCrossServerStateSync.endMembership()`: a team leave, removal, received leave or disband, a
dropped arrival, a clan leave, removal or members change; never a scene change nor a move to another server), keeps its
membership ID in the sync `removedMembershipIds` (also after the server dropped its team copy or unloaded the clan and
created or loaded it again) for at least `TeamsConst.SYNC.ENDED_MEMBERSHIP_LIFETIME_MS` (5 minutes, longer than a
pending arrival and any signed request sent before the removal), dropped by the next ended membership after that
(`keepEndedMembership()`, so the kept ones stay bounded), so a members list a server sent before it got that removal never
adds the member again, an arrival of that membership is refused and an arrival whose owner membership ended here (a
disbanded team) never creates the team again, while a new membership of the player (a new join) is applied. An entry
without a membership ID is never kept as removed. A scene change or arrival join (`CreatePlayerTeamHandler`) joins
only a team that still holds the membership of its record (a pending arrival keeps it in `membershipIds`), so a team
disbanded and formed again by the same owner meanwhile sends the left message instead.

## Teams

- Scene change to a room of this server: `EndPlayerHitChangePointTeamHandler.savePlayerTeam()` keeps the team for the
  next scene, like on a single server, in a changing room record with the membership ID, login count and team data of
  the member, so while it changes the scene it still counts as a team member here and is listed to the other servers
  like a pending arrival (`mapLocalPlayers()`). A record never claimed by a scene join within
  `TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS` (a client closed between both scenes) is dropped like an unclaimed arrival
  (`dropUnclaimedArrival()`), so that member leaves the team like on a logout and a team left with one member ends; an
  expired record of the owner disbands the team, like an owner logout.
- Scene change to another server (`TeamsPlugin.savePlayerTeamOnRoomChange()` on `reldens.endPlayerHitChangePoint` and
  `reldens.playerRelocateToRoom`): the player leaves the team here (modifiers reverted), becomes a remote member, and an
  `arrive` request is sent to the destination with every member (local and remote). A failed or refused arrival
  removes the player from the team, sends its client the team left message and sends its leave (with its session) to
  the team servers, the destination included, so a destination that applied the arrival but lost its answer removes
  that member there too (its join gets the left message) and a team left with one member ends on every server; a
  failed arrival of the owner disbands the team here and sends the disband (an empty player ID with the owner session)
  instead, so that destination disbands its copy too. A
  failed arrival whose mover membership ended while it waited (the team disbanded meanwhile, also replaced by a new
  team of the same owner, or a received leave of the mover) changes nothing (`dropFailedMover()`, the membership is kept
  as removed), since that removal already sent its leave to the team servers, the destination included; a team copy
  only dropped meanwhile (another local member moved away first) or a mover entry only dropped by a received update of
  the destination (sent before it applied the arrival) still ends the mover membership, so the owner still sends its
  disband and a member is still removed with its leave, always also to the destination; a removal on a stale team
  never deletes the new one
  (`removeTeamPlayer()`).
  When no local member is left, this server drops its team copy.
- Arrival (`TeamArrivals.receiveArrival()`, `lib/teams/server/team-arrivals.js`, the `arrivals` of the teams sync,
  which also holds the methods below): the destination creates the team copy when it does not have it (the owner
  entry must come from a configured server or be this server, and a `reldens.beforeTeamCreate` listener can stop it
  with `continueBeforeCreate`; the invite accepted in `TeamJoin` emits its own `reldens.beforeInviteAcceptedTeamCreate`
  with the same event data), applies the members, and
  joins the player when it is already in a
  scene here, or keeps it in `teamChangingRoomPlayers` (with its received data) so it joins on its scene join. An
  arrival for a player already in a team here is refused. A pending arrival is sent as a member of this server in its
  updates and answers (`mapLocalPlayers()`), so the other servers keep this server as a team server and a leave or
  disband sent meanwhile reaches its copy. An arrival never claimed within `TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS`
  (`dropUnclaimedArrival()`, its timer drops only the record it was started for, never a newer arrival of the same
  player) or whose join is rejected here (`reldens.sceneArrivalRejected`, a busy server, also on the server change game
  room join, `dropRejectedArrivals()`) is applied like a leave of that member (`dropArrival()`: its record dropped,
  its membership ended, `removeTeamPlayer()` drops the remote entry the copy still had for it from before its arrival,
  the team copy without local members unless another pending arrival still references it, `fetchPendingArrivals()`,
  and ends a team left with one member), and sends the leave of that player with its session to the team servers, so
  a team left with one member ends there like on any member leave; a dropped arrival of the owner disbands the team copy
  here and on the team servers. A received leave (or an owner removal) of a pending player ends its
  membership and keeps its record, which is no pending arrival any more (a changing room record counts only while the
  team holds its membership), so its next join here sends the left message and consumes it; its timer or a rejected
  join only drops that ended record, never touching a newer membership of the player (`dropArrival()`). A received
  leave of one member (`removeTeamPlayer()`) drops the team copy left with no local member and no live pending arrival,
  and answers true once applied, also when no client here gets the update.
- Updates: `TeamUpdatesHandler.updateTeamPlayers()` only sends the members to the local clients. The `update` (this
  server local members) goes to the team servers only (the remote members servers and the unanswered ones, listed by
  the sync): right away and awaited on a join
  (`TeamJoin`, `CreatePlayerTeamHandler`), queued on a stats change and on an arrival (see below). The update flow is
  the same as the clans one, both are `GroupCrossServerStateSync.sendUpdate()`, `queueUpdate()` and `receiveUpdate()`.
- Leave and disband (`TeamLeave`): a removed remote member is dropped here and the `leave` is sent to the team servers
  (`sendLeave()`, with the login count and the membership ID of the removed player as this server knows them, also when
  its leave ends a team of two, so each server ends its copy only while it still holds that membership); an owner
  disband sends a `leave` with an empty player ID and the session of the owner, which removes the whole team copy there
  and ends the membership of every member. Every member entry of the sync carries the stored login count of its session
  (`loginCount`, next to its data, never sent to the clients). A received leave is ignored when its membership is not
  the one the receiver holds for that player (for the owner on a disband, the player left and joined again meanwhile)
  or its login count is lower than the one the receiver knows (`TeamMemberSession.fetchStaleLeaveReason()`,
  `fetchSession()`, which reads a member playing here, then its changing room record for this team, a pending arrival
  or a scene change while the team holds its membership, then its remote entry; a removed member with such a record
  gets its membership ended and its next join here gets the left message, also on an owner removal), so a late leave never touches the newer membership or login of the player nor a newer team with
  the same ID, while the same login after a scene change (a new session ID), a newer login, a real leave or disband
  after an unanswered update and an unknown count or membership apply. The received membership is kept as ended when it
  is not the one held here for that player (or the team is unknown here), while the held one ends only when the leave
  is applied, so a leave ignored as an older login never ends the current membership it names
  (`TeamMemberSession.fetchEndedMembershipId()`). The leave
  or disband is sent also when a `reldens.beforeTeamDisband` listener stops the local disband or update, since the
  members removed here already left (emitted once, with `continueDisband` for the team end and `continueLeave` for the
  leave that keeps the team). A local disband deletes the stored team before its leave is sent, so a join
  accepted meanwhile creates a new team. A leave or removal that leaves this server with no local member and no live
  pending arrival drops its team copy, unless that listener stopped the local update (like a stopped disband keeps the
  team). The members a leave counts (the team of two that ends, the disband) are the local players, the remote players
  and the live changing room records of the team, a member changing the scene here or a pending arrival
  (`TeamCrossServerStateSync.fetchMemberIds()`, also for a received leave and the owner removal validation), so a leave
  never ends a team of three where one member is changing the scene, the owner can remove a member changing the scene,
  and a disband ends the membership of those records too. A removed member with an older remote entry and a newer
  record (a lost leave) gets both memberships ended (`removeSinglePlayer()`). Removing the owner always disbands the
  team, on every path: a received leave of the owner ID (`removeTeamPlayer()` applies it like an empty player ID, with
  the same owner session checks), the owner removing its own ID (`TeamLeave`), the expired scene change record or the
  dropped arrival of the owner, and its failed arrival to another server; a team never goes on without its owner.

## Clans

Clans are stored rows, so the clan sync expects the servers to share the database.

- Scene change to another server: `ClanDisconnect.disconnectPlayer()` removes the player from the online clan members
  here; the destination loads the clan from the storage on the player join (`CreatePlayerClanHandler`).
- Updates: `ClanUpdatesHandler.updateClanPlayers()` only sends the clan to the local clients. The `update` with this
  server online members goes to every other server: right away and awaited on a login (`CreatePlayerClanHandler`), a
  join (`ClanJoin`) and a disconnect (`ClanDisconnect`, sent before `reldens.clanDisconnectAfterSendUpdate`, so stopping
  that event only stops the local clan update), queued on a stats change. Each server answers with its own
  online members, each answer applied right after it; the group (team or clan) is sent again to the local clients only
  when those answers changed the remote members, and a server that does not answer gets its members dropped from the
  group (logged) and stays one of the group servers (`unansweredServersUrls`, recorded right when its answer fails, so
  a leave or disband sent while the update still waits for the next servers reaches it) until it answers, so the next
  update asks it again
  and its answer adds them back, also when both servers dropped each other members. A received update replaces the
  members of its sender and is sent to the local clients.
- Outdated answers: every update gets a growing ID (`lastUpdateId`) and the group keeps, for each server, the newest
  update ID whose answers are outdated (`outdatedUpdateIds`): an applied answer outdates the older updates answers,
  and any newer change of that server members (its received update, a member of that server removed or left with
  `dropRemotePlayer()`, a member moving there, a clan members change) outdates every update already sent, so a late
  answer or failure never puts back removed members nor older member data.
- Queued updates (`queueUpdate()`): one update per group and per `TeamsConst.SYNC.UPDATE_INTERVAL_MS` (1 second), sent
  with the data of that moment, only when the group has servers to update; a fight never sends a request per hit and a
  received arrival never waits for the other servers.
- Members change (a `members` request with `{isDisbanded}` sent by `ClanJoin` and `ClanLeave` to every other server
  after a join, a leave, a removal or a disband, `ClanCrossServerStateSync.receiveMembersChange()`): the change
  was stored by the sending server, so every other server loads the stored members of the clan again (only the
  `clanMembers` rows, the clan itself stays in memory), removes its online players that are no longer members (clan
  removed message, each after a `reldens.clanLeaveBeforeSendUpdate`, while the members removed by `ClanLeave` on the
  sending server emit `reldens.clanRemoveMemberBeforeSendUpdate` there) and the remote non members; a disband is sent as such, so the servers drop the clan with no load.
  The change is sent through `sendMembersChange()`: a server that does not answer or refuses it (its members load
  failed) gets it again every `TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS` (2 seconds), up to
  `TeamsConst.SYNC.MEMBERS_CHANGE_ATTEMPTS` (15) sends, logged; an applied change always answers true. The received
  changes of a clan are applied one after the other, and a local write during the members load (`Clan.join()` storing
  another row than the kept one, on a login or a clan join, and `ClanLeave`) loads the members again; the row of a
  member no longer stored, or stored with another row ID, is kept as ended. A login joins the member row it read
  before the clan load only when, checked after the received changes of that clan, it is still the stored membership
  (`CreatePlayerClanHandler`: the clan still loaded, the row not kept as ended, and listed by the clan or still stored),
  so a member removed while it logged in gets no clan instead of joining back with its deleted row.

## Related documents

- [Feature modules](../feature-modules.md) (teams module)
