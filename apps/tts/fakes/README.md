# MLX fakes

Fake versions of `mlx`, `mlx_audio` and `mlx_whisper`, so the tests can run the Python scripts on any machine without the real models. The type checker uses them too.

Keep their function signatures matching the real libraries. Nothing else catches it when they drift.
