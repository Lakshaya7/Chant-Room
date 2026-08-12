from channels.layers import get_channel_layer
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.test import TestCase, override_settings
from django.urls import re_path

from .consumers import RoomConsumer
from .models import Room


async def receive_message_type(communicator, message_type):
    while True:
        message = await communicator.receive_json_from()
        if message["type"] == message_type:
            return message


@override_settings(
    CHANNEL_LAYERS={
        "default": {
            "BACKEND": "channels.layers.InMemoryChannelLayer",
        }
    }
)
class RoomTests(TestCase):
    def test_room_code_is_six_digits(self):
        room = Room.objects.create()

        self.assertRegex(room.code, r"^\d{6}$")

    def test_homepage_renders_start_and_join_options(self):
        response = self.client.get("/")

        self.assertContains(response, "Start as host")
        self.assertContains(response, "Join with code")

    def test_join_room_redirects_to_existing_room(self):
        room = Room.objects.create()

        response = self.client.post("/rooms/join/", {"code": room.code})

        self.assertRedirects(response, f"/rooms/{room.code}/", fetch_redirect_response=False)

    async def test_reaction_broadcasts_to_everyone_in_room(self):
        application = URLRouter([re_path(r"ws/rooms/(?P<code>\d{6})/$", RoomConsumer.as_asgi())])
        first = WebsocketCommunicator(application, "/ws/rooms/123456/")
        second = WebsocketCommunicator(application, "/ws/rooms/123456/")

        self.assertTrue((await first.connect())[0])
        self.assertTrue((await second.connect())[0])

        await first.send_json_to({"reaction": "cheer"})

        expected = {"type": "reaction", "reaction": "cheer", "label": "Cheer", "emoji": "👏"}
        self.assertEqual(await receive_message_type(first, "reaction"), expected)
        self.assertEqual(await receive_message_type(second, "reaction"), expected)

        await first.disconnect()
        await second.disconnect()
        await get_channel_layer().flush()

    async def test_host_controls_microphone_policy(self):
        application = URLRouter([re_path(r"ws/rooms/(?P<code>\d{6})/$", RoomConsumer.as_asgi())])
        communicator = WebsocketCommunicator(application, "/ws/rooms/123456/")
        communicator.scope["session"] = {"host_room_123456": True}

        self.assertTrue((await communicator.connect())[0])
        await communicator.receive_json_from()

        await communicator.send_json_to({"type": "mic_policy", "enabled": True})

        self.assertEqual(await communicator.receive_json_from(), {"type": "mic_policy", "enabled": True})

        await communicator.disconnect()
        await get_channel_layer().flush()

    async def test_webrtc_signal_routes_only_to_target_peer(self):
        application = URLRouter([re_path(r"ws/rooms/(?P<code>\d{6})/$", RoomConsumer.as_asgi())])
        host = WebsocketCommunicator(application, "/ws/rooms/123456/")
        viewer = WebsocketCommunicator(application, "/ws/rooms/123456/")
        host.scope["session"] = {"host_room_123456": True}

        self.assertTrue((await host.connect())[0])
        host_state = await receive_message_type(host, "room_state")
        self.assertTrue((await viewer.connect())[0])
        viewer_state = await receive_message_type(viewer, "room_state")

        await viewer.send_json_to(
            {
                "type": "signal",
                "target": host_state["peerId"],
                "signal": {"kind": "answer", "sdp": {"type": "answer", "sdp": "test"}},
            }
        )

        message = await receive_message_type(host, "signal")
        self.assertEqual(message["sender"], viewer_state["peerId"])
        self.assertEqual(message["signal"]["kind"], "answer")

        await host.disconnect()
        await viewer.disconnect()
        await get_channel_layer().flush()
