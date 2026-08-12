from django.urls import path

from . import views


urlpatterns = [
    path("", views.home, name="home"),
    path("rooms/start/", views.create_room, name="create-room"),
    path("rooms/join/", views.join_room, name="join-room"),
    path("rooms/<str:code>/", views.room_detail, name="room"),
]
