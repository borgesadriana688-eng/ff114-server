package main

import "libmadoka/match-server/packet"

const maxQuickChatPayload = 128

// handleQuickChat relays the client's original voice-line ID payload without guessing its encoding.
// Include the sender so local playback is available; in Clash Squad only same-team members receive it.
// BR is solo, so it is intentionally not broadcast to other BR players.
func (s *session) handleQuickChat(p *packet.Packet) {
	if s == nil || s.match == nil || p == nil || len(p.Payload) == 0 || len(p.Payload) > maxQuickChatPayload {
		return
	}
	if s.mode.isBattleRoyale() {
		s.sendData(packet.CmdQuickChat, append([]byte(nil), p.Payload...))
		return
	}
	team := s.team
	for _, recipient := range s.match.players {
		if recipient == s || (team != 0 && recipient.team == team) {
			recipient.sendData(packet.CmdQuickChat, append([]byte(nil), p.Payload...))
		}
	}
}
