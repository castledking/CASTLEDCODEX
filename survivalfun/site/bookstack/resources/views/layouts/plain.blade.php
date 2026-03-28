<!DOCTYPE html>
@php
    $wikiFaviconSvgData = base64_encode(file_get_contents(resource_path('Chunk.svg')));
@endphp
<html lang="{{ isset($locale) ? $locale->htmlLang() : config('app.default_locale') }}"
      dir="{{ isset($locale) ? $locale->htmlDirection() : 'auto' }}"
      class="@yield('document-class')">
<head>
    <title>{{ isset($pageTitle) ? $pageTitle . ' | ' : '' }}Survival Fun Wiki</title>

    <!-- Meta -->
    <meta name="viewport" content="width=device-width">
    <meta charset="utf-8">

    <!-- Styles -->
    <link rel="stylesheet" href="{{ versioned_asset('dist/styles.css') }}">

    <!-- Icons -->
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,{{ $wikiFaviconSvgData }}">
    <link rel="shortcut icon" href="data:image/svg+xml;base64,{{ $wikiFaviconSvgData }}">

    <!-- Custom Styles & Head Content -->
    @include('layouts.parts.custom-styles')
    @include('layouts.parts.custom-head')
</head>
<body>
    @yield('content')
</body>
</html>
