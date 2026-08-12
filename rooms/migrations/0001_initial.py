from django.db import migrations, models
import rooms.models


class Migration(migrations.Migration):
    initial = True

    dependencies = []

    operations = [
        migrations.CreateModel(
            name="Room",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("code", models.CharField(default=rooms.models.generate_room_code, max_length=6, unique=True)),
            ],
        ),
    ]
