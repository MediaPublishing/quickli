<?php
// Optional private media for password-protected Quickli documents.
// Files remain outside the public web directory; WordPress owns access checks.
function quickli_share_maybe_stream_private_media() {
    if (!isset($_GET['quickli_media'])) return;
    $share_id = absint($_GET['quickli_media']);
    $share = get_post($share_id);
    $expiry = (int) get_post_meta($share_id, 'quickli_expires_at', true);
    header('X-Robots-Tag: noindex, nofollow, noarchive');
    header('X-Content-Type-Options: nosniff');
    header('Cross-Origin-Resource-Policy: same-origin');
    if (!in_array($_SERVER['REQUEST_METHOD'], array('GET','HEAD'), true)) { status_header(405); exit; }
    if (!$share || $share->post_type !== 'quickli_share' || $share->post_status !== 'publish'
        || empty($share->post_password) || post_password_required($share) || ($expiry && time() > $expiry)) {
        status_header(403); header('Cache-Control: no-store'); exit;
    }
    $key = get_post_meta($share_id, 'quickli_private_media_key', true);
    $part = isset($_GET['part']) ? $_GET['part'] : '';
    if (!is_string($key) || !preg_match('/^[a-f0-9-]{36}$/D',$key)
        || !in_array($part,array('1','2'),true)) { status_header(404); exit; }
    $path = dirname(ABSPATH) . '/quickli-private-media/' . $key . '/part-' . $part . '.mp4';
    if (!is_file($path)) { status_header(404); exit; }
    $size=filesize($path); $start=0; $end=$size-1; $partial=false;
    if (!empty($_SERVER['HTTP_RANGE'])) {
        if (!preg_match('/^bytes=(\d*)-(\d*)$/D',trim($_SERVER['HTTP_RANGE']),$m)
            || ($m[1] === '' && $m[2] === '')) {
            status_header(416); header('Content-Range: bytes */'.$size); exit;
        }
        if ($m[1] === '') $start=max(0,$size-(int)$m[2]);
        else { $start=(int)$m[1]; if ($m[2] !== '') $end=min($end,(int)$m[2]); }
        if ($start > $end || $start >= $size) { status_header(416); header('Content-Range: bytes */'.$size); exit; }
        $partial=true;
    }
    while(ob_get_level()) ob_end_clean();
    header_remove('Cache-Control'); header_remove('Expires');
    header('Cache-Control: private, no-store'); header('Content-Type: video/mp4');
    header('Accept-Ranges: bytes'); header('Content-Length: '.($end-$start+1));
    if($partial) { status_header(206); header('Content-Range: bytes '.$start.'-'.$end.'/'.$size); }
    if($_SERVER['REQUEST_METHOD'] === 'HEAD') exit;
    @set_time_limit(0); $file=fopen($path,'rb'); fseek($file,$start); $remaining=$end-$start+1;
    while($remaining > 0 && !feof($file) && !connection_aborted()) {
        $chunk=fread($file,min(512*1024,$remaining));
        if($chunk === false || $chunk === '') break;
        echo $chunk; $remaining-=strlen($chunk); flush();
    }
    fclose($file); exit;
}
add_action('template_redirect','quickli_share_maybe_stream_private_media',0);
