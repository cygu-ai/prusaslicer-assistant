#include "AssistantPanel.hpp"

#include <algorithm>
#include <vector>

#include <nlohmann/json.hpp>

#include <wx/button.h>
#include <wx/dcclient.h>
#include <wx/ffile.h>
#include <wx/filefn.h>
#include <wx/filename.h>
#include <wx/frame.h>
#include <wx/sizer.h>
#include <wx/stattext.h>
#include <wx/utils.h>
#ifdef SLIC3R_HAS_WEBKIT
#include <wx/webview.h>
#endif

#include "Slic3r/App/AppConfigInteractor.hpp"
#include "Slic3r/App/AppServices.hpp"
#include "Slic3r/App/Localization.hpp"
#include "Slic3r/App/WX/StringConversions.hpp"
#include "Slic3r/App/WX/WebView/WebView.hpp"
#include "Slic3r/App/WX/WidgetsConfig.hpp"
#include "Slic3r/Log.hpp"

namespace Slic3r::App::Desktop {

namespace {

constexpr int min_width        = 320;
constexpr int min_content      = 640;
constexpr int poll_interval_ms = 200;
constexpr int max_polls        = 150; // 30 seconds

wxString tr(const char* french, const char* english)
{
    return WX::from_u8(localization().active_language().rfind("fr", 0) == 0 ? french : english);
}

wxString agent_home()
{
    wxString home;
    if (wxGetEnv(L"PRUSASLICER_AGENT_HOME", &home) && !home.empty()) {
        return home;
    }
    return wxFileName(wxGetHomeDir(), L".prusaslicer-agent").GetFullPath();
}

wxString read_file(const wxString& path)
{
    wxString text;
    if (wxFileExists(path)) {
        wxFFile file(path, L"rb");
        if (file.IsOpened()) {
            file.ReadAll(&text, wxConvUTF8);
        }
    }
    return text;
}

nlohmann::json read_json(const wxString& path)
{
    return nlohmann::json::parse(WX::into_u8(read_file(path)), nullptr, false);
}

/** The command that `node src/main.mjs --register` stored when the service was installed. */
std::vector<wxString> service_command()
{
    const nlohmann::json install = read_json(wxFileName(agent_home(), L"install.json").GetFullPath());
    if (install.is_object() && install.contains("node") && install["node"].is_string()
        && install.contains("script") && install["script"].is_string())
    {
        const wxString registered_node   = WX::from_u8(install["node"].get<std::string>());
        const wxString registered_script = WX::from_u8(install["script"].get<std::string>());
        if (wxFileExists(registered_node) && wxFileExists(registered_script)) {
            return {registered_node, registered_script};
        }
    }

    return {};
}

} // namespace

void AssistantPanel::attach(wxFrame* frame, wxWindow* content)
{
#ifdef SLIC3R_HAS_WEBKIT
    AssistantPanel* panel = new AssistantPanel(frame);
    wxBoxSizer* sizer     = new wxBoxSizer(wxHORIZONTAL);
    sizer->Add(content, wxSizerFlags(1).Expand());
    sizer->Add(panel, wxSizerFlags().Expand());
    frame->SetSizer(sizer);
    frame->Layout();
#endif
}

AssistantPanel::AssistantPanel(wxFrame* frame) :
    wxPanel(frame),
    m_frame(frame),
    m_poll_timer(this),
    m_status_listener_scope(AppServices::instance().mcp_server_status_model(), *this)
{
    WX::WidgetsConfig* config = WX::WidgetsConfig::instance();
    const wxColour background = config->get_window_default_clr();
    const wxColour foreground = config->get_label_clr_default();
    SetBackgroundColour(background);
    load_layout();

    m_sash = new wxWindow(this, wxID_ANY, wxDefaultPosition, wxSize(FromDIP(5), -1));
    m_sash->SetBackgroundColour(config->get_highlight_default_clr());
    m_sash->SetCursor(wxCursor(wxCURSOR_SIZEWE));

    m_body = new wxPanel(this);
    m_body->SetBackgroundColour(background);
    m_body_sizer = new wxBoxSizer(wxVERTICAL);

    m_notice = new wxPanel(m_body);
    m_notice->SetBackgroundColour(background);
    m_message = new wxStaticText(m_notice, wxID_ANY, wxEmptyString);
    m_message->SetForegroundColour(foreground);
    m_enable = new wxButton(m_notice, wxID_ANY, tr("Activer", "Enable"));
    wxBoxSizer* notice_sizer = new wxBoxSizer(wxVERTICAL);
    notice_sizer->Add(m_message, wxSizerFlags().Expand().Border(wxALL, FromDIP(12)));
    notice_sizer->Add(m_enable, wxSizerFlags().Border(wxLEFT | wxRIGHT | wxBOTTOM, FromDIP(12)));
    m_notice->SetSizer(notice_sizer);
    m_body_sizer->Add(m_notice, wxSizerFlags().Expand());
    m_body->SetSizer(m_body_sizer);

    wxButton* button = new wxButton(
        this,
        wxID_ANY,
        tr("IA", "AI"),
        wxDefaultPosition,
        wxSize(FromDIP(30), FromDIP(44)),
        wxBORDER_NONE
    );
    button->SetBackgroundColour(background);
    button->SetForegroundColour(foreground);
    button->SetToolTip(tr("Assistant (Ctrl+Maj+A)", "Assistant (Ctrl+Shift+A)"));

    wxBoxSizer* sizer = new wxBoxSizer(wxHORIZONTAL);
    sizer->Add(m_sash, wxSizerFlags().Expand());
    sizer->Add(m_body, wxSizerFlags(1).Expand());
    sizer->Add(button, wxSizerFlags().Top().Border(wxTOP, FromDIP(8)));
    SetSizer(sizer);

    button->Bind(wxEVT_BUTTON, [this](wxCommandEvent&) { toggle(); });
    m_enable->Bind(
        wxEVT_BUTTON,
        [](wxCommandEvent&)
        { AppServices::instance().app_config_interactor().set("mcp_server_enabled", true); }
    );
    m_frame->Bind(
        wxEVT_CHAR_HOOK,
        [this](wxKeyEvent& event)
        {
            if (event.GetKeyCode() == 'A' && event.GetModifiers() == (wxMOD_CONTROL | wxMOD_SHIFT)) {
                toggle();
            } else {
                event.Skip();
            }
        }
    );
    Bind(wxEVT_TIMER, [this](wxTimerEvent&) { on_poll(); }, m_poll_timer.GetId());

    m_sash->Bind(wxEVT_LEFT_DOWN, [this](wxMouseEvent&) { m_sash->CaptureMouse(); });
    m_sash->Bind(
        wxEVT_MOTION,
        [this](wxMouseEvent& event)
        {
            if (m_sash->HasCapture() && event.LeftIsDown()) {
                const int mouse_x = m_sash->ClientToScreen(event.GetPosition()).x;
                const int body_right = m_body->ClientToScreen(wxPoint(m_body->GetSize().x, 0)).x;
                set_width(ToDIP(body_right - mouse_x));
            }
        }
    );
    m_sash->Bind(
        wxEVT_LEFT_UP,
        [this](wxMouseEvent&)
        {
            if (m_sash->HasCapture()) {
                m_sash->ReleaseMouse();
                save_layout();
            }
        }
    );
    // wxWidgets asserts when a lost capture is not handled.
    m_sash->Bind(wxEVT_MOUSE_CAPTURE_LOST, [](wxMouseCaptureLostEvent&) {});

    m_sash->Hide();
    m_body->Hide();
    if (m_is_open) {
        m_is_open = false;
        // The window is still being constructed.
        CallAfter([this]() { set_open(true); });
    }
}

void AssistantPanel::toggle()
{
    set_open(!m_is_open);
    save_layout();
}

void AssistantPanel::set_open(const bool open)
{
    m_is_open = open;
    m_sash->Show(open);
    m_body->Show(open);
    set_width(m_width);
    if (open) {
        update();
#ifdef SLIC3R_HAS_WEBKIT
        if (m_web_view && m_web_view->IsShown()) {
            m_web_view->SetFocus();
        }
#endif
    }
}

void AssistantPanel::set_width(const int width)
{
    const int available = ToDIP(m_frame->GetClientSize().x) - min_content;
    m_width             = std::clamp(width, min_width, std::max(min_width, available));
    m_body->SetMinSize(wxSize(FromDIP(m_width), -1));
    m_message->Wrap(FromDIP(m_width - 24));
    m_frame->Layout();
}

void AssistantPanel::on_mcp_server_status_changed(const Mcp::McpServerStatus&)
{
    if (m_is_open) {
        update();
    }
}

void AssistantPanel::update()
{
    const Mcp::McpServerStatus& status =
        AppServices::instance().mcp_server_status_model().status();
    if (status.state == Mcp::McpServerState::Off) {
        show_message(
            tr("L'assistant a besoin du serveur MCP de PrusaSlicer. Il n'accepte que les "
               "programmes de cet ordinateur.",
               "The assistant needs the MCP server of PrusaSlicer. It only accepts programs on "
               "this computer."),
            true
        );
        return;
    }
    if (status.state == Mcp::McpServerState::Failed) {
        show_message(
            tr("Le serveur MCP n'a pas démarré. Voyez Preferences, puis Services.",
               "The MCP server did not start. See Preferences, then Services.")
        );
        return;
    }

    const std::string key = status.is_key_required ? status.key : std::string{};
    if (m_web_view && status.url == m_linked_url && key == m_linked_key) {
        m_notice->Hide();
        m_web_view->Show();
        m_body->Layout();
        return;
    }
    m_linked_url = status.url;
    m_linked_key = key;
    start_service();
}

void AssistantPanel::start_service()
{
    const std::vector<wxString> command = service_command();
    if (command.empty()) {
        show_message(
            tr("Le service de l'assistant n'est pas installé.",
               "The service of the assistant is not installed.")
        );
        return;
    }

    if (!m_announce_file.empty()) {
        wxRemoveFile(m_announce_file);
    }
    m_announce_file = wxFileName::CreateTempFileName(L"psa");

    // The key goes through the environment: other programs can read a command line.
    wxExecuteEnv environment;
    wxGetEnvMap(&environment.env);
    environment.env[L"PRUSASLICER_MCP_URL"] = WX::from_u8(m_linked_url);
    environment.env[L"PRUSASLICER_MCP_KEY"] = WX::from_u8(m_linked_key);

    std::vector<wxString> arguments = command;
    arguments.emplace_back(L"--announce");
    arguments.push_back(m_announce_file);
    std::vector<const wchar_t*> argv;
    for (const wxString& argument : arguments) {
        argv.push_back(argument.wc_str());
    }
    argv.push_back(nullptr);

    if (wxExecute(argv.data(), wxEXEC_ASYNC | wxEXEC_HIDE_CONSOLE, nullptr, &environment) == 0) {
        SPDLOG_ERROR("The assistant service could not be started.");
        show_message(
            tr("Le service de l'assistant n'a pas pu démarrer.",
               "The service of the assistant could not be started.")
        );
        return;
    }

    if (!m_web_view) {
        show_message(tr("Démarrage de l'assistant…", "Starting the assistant…"));
    }
    m_poll_count = 0;
    m_poll_timer.Start(poll_interval_ms);
}

void AssistantPanel::on_poll()
{
    const wxString url = read_file(m_announce_file).Trim();
    const bool is_ready = url.StartsWith(L"http://127.0.0.1:");
    if (!is_ready && ++m_poll_count < max_polls) {
        return;
    }

    m_poll_timer.Stop();
    wxRemoveFile(m_announce_file);
    m_announce_file.clear();
    if (is_ready) {
        show_page(url);
    } else {
        SPDLOG_ERROR("The assistant service did not answer in time.");
        show_message(
            tr("Le service de l'assistant ne répond pas. Fermez puis rouvrez ce panneau.",
               "The service of the assistant does not answer. Close and reopen this panel.")
        );
        m_linked_url.clear();
    }
}

void AssistantPanel::show_page(const wxString& service_url)
{
#ifdef SLIC3R_HAS_WEBKIT
    const wxString url = service_url
        + (WX::WidgetsConfig::instance()->dark_mode() ? L"&theme=dark" : L"&theme=light");
    if (!m_web_view) {
        wxWebView* web_view = WX::WebView::web_view_new();
        if (!web_view || !WX::WebView::web_view_create(web_view, m_body, url, {"assistant"})) {
            show_message(
                tr("Le navigateur intégré n'a pas pu démarrer.",
                   "The embedded web browser could not be started.")
            );
            return;
        }
        m_web_view = web_view;
        m_body_sizer->Add(m_web_view, wxSizerFlags(1).Expand());
        m_body->Bind(
            wxEVT_WEBVIEW_SCRIPT_MESSAGE_RECEIVED,
            [this](wxWebViewEvent& event) { on_script_message(event.GetString()); },
            m_web_view->GetId()
        );
        // The panel only ever shows the page of the local service.
        m_body->Bind(
            wxEVT_WEBVIEW_NAVIGATING,
            [](wxWebViewEvent& event)
            {
                if (!event.GetURL().StartsWith(L"http://127.0.0.1:")
                    && event.GetURL() != L"about:blank")
                {
                    event.Veto();
                }
            },
            m_web_view->GetId()
        );
    } else {
        m_web_view->LoadURL(url);
    }
    m_notice->Hide();
    m_web_view->Show();
    m_body->Layout();
#endif
}

void AssistantPanel::on_script_message(const wxString& message)
{
    // After the handler, because both can change the web view that is sending the message.
    if (message == L"toggle") {
        CallAfter([this]() { toggle(); });
    } else if (message == L"restart" && !m_poll_timer.IsRunning()) {
        CallAfter([this]() { start_service(); });
    }
}

void AssistantPanel::show_message(const wxString& text, const bool offer_enable)
{
#ifdef SLIC3R_HAS_WEBKIT
    if (m_web_view) {
        m_web_view->Hide();
    }
#endif
    m_message->SetLabel(text);
    m_message->Wrap(FromDIP(m_width - 24));
    m_enable->Show(offer_enable);
    m_notice->Show();
    m_notice->Layout();
    m_body->Layout();
}

void AssistantPanel::load_layout()
{
    const nlohmann::json layout = read_json(wxFileName(agent_home(), L"panel.json").GetFullPath());
    if (layout.is_object()) {
        if (layout.contains("open") && layout["open"].is_boolean()) {
            m_is_open = layout["open"].get<bool>();
        }
        if (layout.contains("width") && layout["width"].is_number_integer()) {
            m_width = std::clamp(layout["width"].get<int>(), min_width, 2000);
        }
    }
}

void AssistantPanel::save_layout() const
{
    const wxString home = agent_home();
    if (!wxDirExists(home) && !wxFileName::Mkdir(home, wxS_DIR_DEFAULT, wxPATH_MKDIR_FULL)) {
        return;
    }
    wxFFile file(wxFileName(home, L"panel.json").GetFullPath(), L"wb");
    if (file.IsOpened()) {
        const nlohmann::json layout{{"open", m_is_open}, {"width", m_width}};
        file.Write(WX::from_u8(layout.dump()), wxConvUTF8);
    }
}

} // namespace Slic3r::App::Desktop
