import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import discord
from nacl.signing import SigningKey

from magna.activity.access import BUSY, DISCORD_CALLS, DISCORD_WINDOW, Access, Identity, Invitations


def member():
    channel = Mock(spec=discord.VoiceChannel, id=12)
    return SimpleNamespace(
        id=34, guild=SimpleNamespace(id=56), display_name="João",
        avatar=SimpleNamespace(key="abc"), guild_avatar=None, voice=SimpleNamespace(channel=channel),
    )


class LinkTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        clock = patch("magna.activity.access.time.time", return_value=100.25)
        self.now = clock.start()
        self.addCleanup(clock.stop)
        key = SigningKey.generate()
        self.invites = Invitations(bytes(key).hex(), {"56"})
        self.public = bytes(key.verify_key).hex()
        self.access = Access("browser", {"56"}, verify_key_hex=self.public)
        self.member = member()

    async def test_one_use_link_with_signed_discord_identity(self):
        ticket = self.invites.issue(self.member)
        self.assertRegex(ticket, r"^[A-Za-z0-9_-]+$")
        self.now.return_value += 119.9
        payload = dict(ticket=ticket, uid="fake", scope="7", room="999", name="Anônimo")
        user = await self.access.authenticate(None, payload)
        self.assertEqual(user, Identity(
            "34", "João", "https://cdn.discordapp.com/avatars/34/abc.png?size=128", "56", "12"
        ))
        with self.assertRaises(ValueError):
            await self.access.authenticate(None, payload)
        # Two invitations issued at exactly the same instant are independent.
        tickets = [self.invites.issue(self.member) for _ in range(2)]
        for ticket in tickets:
            self.assertEqual(await self.access.authenticate(None, {"ticket": ticket}), user)

    async def test_guild_and_voice_checked_at_issuance(self):
        self.member.guild.id = 78
        with self.assertRaises(ValueError):
            self.invites.issue(self.member)
        self.member.guild.id = 56
        for voice in (None, SimpleNamespace(channel=None), SimpleNamespace(channel=Mock(spec=discord.StageChannel))):
            self.member.voice = voice
            with self.assertRaises(ValueError):
                self.invites.issue(self.member)

    async def test_button_fits_discord_limit_with_long_name_and_guild_avatar(self):
        self.member.display_name = "🤖" * 32
        self.member.guild_avatar = SimpleNamespace(key="a_" + "b" * 32)
        ticket = self.invites.issue(self.member)
        self.assertLessEqual(len(ticket) + 128, 512)  # includes space for URL prefix
        user = await self.access.authenticate(None, {"ticket": ticket})
        self.assertEqual(user.name, self.member.display_name)
        self.assertIn("/guilds/56/users/34/avatars/a_", user.avatar)

    async def test_expired_or_pre_restart_ticket_invalid(self):
        payload = {"ticket": self.invites.issue(self.member)}
        await self.access.authenticate(None, payload)
        self.now.return_value += 1
        restarted = Access("browser", {"56"}, verify_key_hex=self.public)
        with self.assertRaises(ValueError):
            await restarted.authenticate(None, payload)
        fresh = {"ticket": self.invites.issue(self.member)}
        self.now.return_value += 120
        with self.assertRaises(ValueError):
            await restarted.authenticate(None, fresh)

    async def test_bad_signature_format_or_scope_denied(self):
        ticket = self.invites.issue(self.member)
        wrong_key = SigningKey.generate()
        untrusted = Invitations(bytes(wrong_key).hex(), {"56"})
        for invalid in (None, {}, "bad", "a", "z" * 3000, "bad!", ticket[1:],
                        untrusted.issue(self.member), ticket[:10] + "abcd" + ticket[10:]):
            with self.assertRaises(ValueError):
                await self.access.authenticate(None, {"ticket": invalid})
        denied = Access("browser", {"99"}, verify_key_hex=self.public)
        with self.assertRaises(ValueError):
            await denied.authenticate(None, {"ticket": ticket})
        await self.access.authenticate(None, {"ticket": ticket})

    async def test_browser_does_not_accept_oauth(self):
        with self.assertRaises(ValueError):
            await self.access.authenticate(None, {"accessToken": "token", "instanceId": "instance"})
        with self.assertRaises(ValueError):
            await self.access.exchange(None, "code")
        for cls, args in ((Access, ("browser", {"56"})), (Invitations, ("abcdef", {"56"}))):
            with self.assertRaises(ValueError):
                cls(*args)


def response(data, status=200):
    request = MagicMock()
    request.__aenter__.return_value = SimpleNamespace(status=status, json=AsyncMock(return_value=data))
    return request


class EmbeddedTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.access = Access("discord", {"56"}, "70", "client-secret", "activity-token")
        self.session = Mock()
        self.instance = "i-12345-gc-56-12"
        self.payload = dict(accessToken="access-token", instanceId=self.instance,
                            scope="other", room="other", uid="other")
        self.auth = {
            "application": {"id": "70"}, "scopes": ["identify"],
            "user": {"id": "34", "username": "joe", "global_name": "João", "avatar": "abc"},
        }
        self.activity = {
            "application_id": "70", "instance_id": self.instance,
            "location": {"guild_id": "56", "channel_id": "12"}, "users": ["34"],
        }

    async def test_sdk_exchange_and_session(self):
        self.session.post.return_value = response({"access_token": "access-token"})
        result = await self.access.exchange(self.session, "code")
        self.assertEqual(result, "access-token")
        self.session.post.assert_called_once_with(
            "https://discord.com/api/oauth2/token", allow_redirects=False,
            data=dict(grant_type="authorization_code", client_id="70",
                      client_secret="client-secret", code="code"),
        )
        self.session.get.side_effect = [response(self.auth), response(self.activity)]
        user = await self.access.authenticate(self.session, self.payload)
        self.assertEqual(user, Identity(
            "34", "João", "https://cdn.discordapp.com/avatars/34/abc.png?size=128", "56", self.instance
        ))
        oauth, check = self.session.get.call_args_list
        self.assertEqual(oauth.args[0], "https://discord.com/api/v10/oauth2/@me")
        self.assertEqual(oauth.kwargs["headers"], {"Authorization": "Bearer access-token"})
        self.assertEqual(check.args[0], "https://discord.com/api/v10/applications/70/activity-instances/" + self.instance)
        self.assertEqual(check.kwargs["headers"], {"Authorization": "Bot activity-token"})
        self.assertFalse(check.kwargs["allow_redirects"])

    async def test_token_bound_to_app_and_user_before_checking_instance(self):
        for changes in (dict(application={"id": "71"}), dict(scopes=[]), dict(user=None),
                        dict(user={"id": "34"}), dict(scopes="identify")):
            self.session.get.return_value = response(dict(self.auth, **changes))
            with self.assertRaises(ValueError):
                await self.access.authenticate(self.session, self.payload)
            self.session.get.assert_called_once()
            self.session.get.reset_mock()

    async def test_exact_instance_membership_and_guild_required(self):
        for changes in (dict(application_id="71"), dict(instance_id="other"), dict(users=["345"]),
                        dict(users="34"), dict(location={"guild_id": "57"}), dict(location={})):
            self.session.get.side_effect = [response(self.auth), response(dict(self.activity, **changes))]
            with self.assertRaises(ValueError):
                await self.access.authenticate(self.session, self.payload)

    async def test_missing_malformed_or_incompatible_payload(self):
        for payload in (None, {}, {"ticket": "ticket"}, dict(self.payload, instanceId="../x"),
                        dict(self.payload, accessToken="a\nb"), dict(self.payload, instanceId=[])):
            with self.assertRaises(ValueError):
                await self.access.authenticate(self.session, payload)
        self.session.get.assert_not_called()

    async def test_discord_calls_capped_for_the_whole_service(self):
        self.session.post.return_value = response({"error": "invalid_grant"}, 400)
        with patch("magna.activity.access.time.monotonic", return_value=1000.0) as clock:
            for _ in range(DISCORD_CALLS):
                with self.assertRaises(ValueError):
                    await self.access.exchange(self.session, "junk")
            self.session.post.reset_mock()
            for attempt in (lambda: self.access.exchange(self.session, "junk"),
                            lambda: self.access.authenticate(self.session, self.payload)):
                with self.assertRaises(ValueError) as exc:
                    await attempt()
                self.assertEqual(str(exc.exception), BUSY)
            self.session.post.assert_not_called()
            self.session.get.assert_not_called()
            clock.return_value += DISCORD_WINDOW
            self.session.post.return_value = response({"access_token": "access-token"})
            self.assertEqual(await self.access.exchange(self.session, "code"), "access-token")

    async def test_invalid_oauth_responses_do_not_leak_tokens(self):
        for failed in (response({"error": "client-secret"}, 400), response({}), response(None)):
            self.session.post.return_value = failed
            with self.assertRaises(ValueError) as exc:
                await self.access.exchange(self.session, "private-code")
            self.assertNotIn("client-secret", str(exc.exception))
            self.assertNotIn("private-code", str(exc.exception))
        self.session.get.side_effect = [response(self.auth), response({}, 404)]
        with self.assertRaises(ValueError):
            await self.access.authenticate(self.session, self.payload)
