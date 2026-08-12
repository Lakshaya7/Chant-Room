from random import SystemRandom

from django.db import models


def generate_room_code():
    return str(SystemRandom().randint(100000, 999999))


class Room(models.Model):
    code = models.CharField(max_length=6, unique=True, default=generate_room_code)

    def __str__(self):
        return self.code
