@php
    $appName = 'Survival Fun Wiki';
    $logoSvgData = base64_encode(file_get_contents(resource_path('Chunk.svg')));
@endphp
<a href="{{ url('/') }}" data-shortcut="home_view" class="logo">
    <img
        class="logo-image"
        src="data:image/svg+xml;base64,{{ $logoSvgData }}"
        alt="{{ $appName }} logo">
    <span class="logo-text">{{ $appName }}</span>
</a>
