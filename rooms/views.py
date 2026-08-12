from django.contrib import messages
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_POST

from .models import Room


def home(request):
    return render(request, "rooms/home.html")


@require_POST
def create_room(request):
    room = Room.objects.create()
    request.session[f"host_room_{room.code}"] = True
    return redirect("room", code=room.code)


@require_POST
def join_room(request):
    code = "".join(character for character in request.POST.get("code", "") if character.isdigit())
    if len(code) != 6 or not Room.objects.filter(code=code).exists():
        messages.error(request, "That room code is not active.")
        return redirect("home")
    return redirect("room", code=code)


def room_detail(request, code):
    room = get_object_or_404(Room, code=code)
    is_host = request.session.get(f"host_room_{room.code}", False)
    return render(request, "rooms/room.html", {"room": room, "is_host": is_host})
