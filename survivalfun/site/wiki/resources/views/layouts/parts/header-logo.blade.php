@php
    $appName = 'Survival Fun Wiki';
@endphp
<a href="{{ url('/') }}" data-shortcut="home_view" class="logo">
    <span class="logo-image" aria-hidden="true" style="display:inline-flex; align-items:center; justify-content:center; height:43px; width:43px;">
        {!! file_get_contents(resource_path('Chunk.svg')) !!}
    </span>
    <span class="logo-text">{{ $appName }}</span>
</a>
