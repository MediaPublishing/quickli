<?php
// CGI-only test double. No connection to a WordPress site or database.
if (PHP_SAPI !== 'cgi-fcgi' || getenv('QUICKLI_FIXTURE') !== 'synthetic') exit;
define('ABSPATH', getenv('FIXTURE_ROOT') . '/wp/');
function add_action() {}
function add_filter() {}
function register_activation_hook() {}
function register_deactivation_hook() {}
function nocache_headers() { header('Cache-Control: no-store'); }
function status_header($status) { http_response_code($status); }
function get_bloginfo() { return 'Fixture'; }
function get_the_password_form() { return '<form>fixture-lock</form>'; }
function get_the_title($p) { return $p->post_title; }
function esc_html($s) { return htmlspecialchars($s); }
function esc_attr($s) { return htmlspecialchars($s); }
function sanitize_text_field($s) { return trim($s); }
function wp_kses_post($s) { return strip_tags($s); }
function wp_slash($s) { return addslashes($s); }
function absint($n) { return abs((int)$n); }
function setup_postdata() {}
function wp_reset_postdata() {}
function is_wp_error($r) { return false; }
function home_url($s) { return 'https://fixture.invalid' . $s; }
function current_user_can($cap, $id = null) {
    if ($id !== null && $id !== 42) return false;
    return in_array($cap, $GLOBALS['caps'], true);
}
class WP_REST_Request extends ArrayObject {
    function get_json_params() { return $this->getArrayCopy(); }
}
class WP_REST_Response {
    function __construct(public $data, public $status) {}
}
class WP_Query {
    public $posts = [];
    function __construct($args) {
        $p = get_post(42);
        if ($p && in_array($args['post_status'], ['any', $p->post_status], true)
            && $args['meta_query'][0]['value'] === get_post_meta(42, QUICKLI_SHARE_META_TOKEN, true)) {
            $this->posts = [42];
        }
    }
}
function get_post($id) { return $id === 42 ? $GLOBALS['record'] : null; }
function wp_insert_post($values) {
    $GLOBALS['record'] = (object)['ID'=>42, 'post_password'=>''];
    return wp_update_post($values);
}
function wp_update_post($values) {
    foreach ($values as $k=>$v) $GLOBALS['record']->$k = is_string($v) ? stripslashes($v) : $v;
    return 42;
}
function wp_delete_post($id) {
    if (isset($_GET['fail'])) return false;
    $old = get_post($id);
    $GLOBALS['record'] = null;
    return $old;
}
function update_post_meta($id, $key, $value) {
    $GLOBALS['fields'][$key] = is_string($value) ? stripslashes($value) : $value;
    return true;
}
function get_post_meta($id, $key, $single) { return $GLOBALS['fields'][$key] ?? ''; }
function delete_post_meta($id, $key) { unset($GLOBALS['fields'][$key]); }
function post_password_required($p) { return $p->post_password !== '' && !isset($_GET['unlocked']); }
function get_query_var($key) { return $key === QUICKLI_SHARE_QUERY_VAR ? $GLOBALS['token'] : ''; }
require __DIR__ . '/../wordpress-plugin/quickli-share.php';

$caps = ['edit_posts', 'edit_post', 'publish_posts', 'unfiltered_html', 'delete_post'];
function share($params) { return quickli_share_rest_upsert(new WP_REST_Request($params)); }
$created = share(['title'=>'Fixture', 'share_type'=>'html_document', 'content_html'=>'first',
    'password'=>'synthetic', 'expires_in'=>'1 hour']);
$token = get_post_meta(42, QUICKLI_SHARE_META_TOKEN, true);
$id = new WP_REST_Request(['id'=>42]);
$update = ['share_id'=>42, 'content_html'=>'second'];
if (isset($_GET['restore'])) {
    $original = get_post_meta(42, QUICKLI_SHARE_META_FULL_HTML, true);
    $changed = share($update);
    $second = get_post_meta(42, QUICKLI_SHARE_META_FULL_HTML, true);
    $restored = share(['share_id'=>42, 'content_html'=>$original]);
    echo json_encode([$changed->status, $second, $restored->status,
        get_post_meta(42, QUICKLI_SHARE_META_FULL_HTML, true),
        $created->data === $restored->data, post_password_required(get_post(42))]);
    exit;
}
if (isset($_GET['api'])) {
    if (isset($_GET['invalid'])) {
        echo json_encode([share(['share_id'=>'42-invalid'])->status,
            share(['share_id'=>42, 'password'=>null])->status]);
        exit;
    }
    $changed = share($update);
    $read = quickli_share_rest_get($id);
    $result = [$created->status, $changed->status, $read->data['password_protected'],
        $created->data['url'] === $read->data['url'],
        $created->data['expires_at'] === $read->data['expires_at'] && $read->data['expires_at'] > time()];
    $caps = ['edit_posts'];
    $result[] = quickli_share_rest_get($id)->status;
    $result[] = share($update)->status;
    $result[] = quickli_share_rest_delete($id)->status;
    $caps[] = 'edit_post';
    $result[] = share($update)->status;
    echo json_encode($result);
    exit;
}
if (isset($_GET['revoke'])) {
    $response = quickli_share_rest_delete($id);
    if (isset($_GET['fail'])) {
        echo json_encode([$response->status, (bool)get_post(42)]);
        exit;
    }
}
if (isset($_GET['draft'])) $record->post_status = 'draft';
if (isset($_GET['expired'])) $fields[QUICKLI_SHARE_META_EXPIRES] = time() - 5;
if (isset($_GET['cleared'])) share(['share_id'=>42, 'password'=>'']);
if (isset($_GET['quickli_media'])) {
    $fields['quickli_private_media_key'] = '00000000-0000-0000-0000-000000000001';
    quickli_share_maybe_stream_private_media();
}
quickli_share_template_redirect();
