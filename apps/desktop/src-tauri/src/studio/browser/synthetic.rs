//! Local synthetic pages used to verify bound browser tools without a live site.
use super::policy::synthetic_url_allowed;
use super::types::{BrowserElement, BrowserSnapshot};
use std::collections::HashMap;

pub const INDEX_HTML: &str = include_str!("fixtures/index.html");
pub const NEXT_HTML: &str = include_str!("fixtures/next.html");

#[derive(Clone)]
struct Page {
    url: String,
    title: String,
    status: String,
    name: String,
}

pub struct SyntheticDriver {
    origin: String,
    page: Page,
}

impl SyntheticDriver {
    pub fn open(origin: &str) -> Result<Self, String> {
        let url = format!("{origin}/synthetic/index.html");
        if !synthetic_url_allowed(&url) {
            return Err("synthetic_origin_denied".into());
        }
        Ok(Self {
            origin: origin.trim_end_matches('/').to_owned(),
            page: Page {
                url,
                title: "合成首页".into(),
                status: "idle".into(),
                name: String::new(),
            },
        })
    }

    pub fn snapshot(&self) -> BrowserSnapshot {
        snapshot_for(&self.page)
    }

    pub fn click(&mut self, selector: &str) -> Result<BrowserSnapshot, String> {
        match (self.page.title.as_str(), selector) {
            ("合成首页", "#go") => self.page.status = "clicked".into(),
            ("合成首页", "#next") => {
                self.page.url = format!("{}/synthetic/next.html", self.origin);
                self.page.title = "合成第二页".into();
                self.page.status = "arrived".into();
            }
            ("合成第二页", "#back") => {
                self.page.url = format!("{}/synthetic/index.html", self.origin);
                self.page.title = "合成首页".into();
                self.page.status = "idle".into();
            }
            _ => return Err("selector_missing".into()),
        }
        Ok(self.snapshot())
    }

    pub fn input(&mut self, selector: &str, text: &str) -> Result<BrowserSnapshot, String> {
        if self.page.title != "合成首页" || selector != "#name" {
            return Err("selector_missing".into());
        }
        self.page.name = text.to_owned();
        self.page.status = format!("typed:{text}");
        Ok(self.snapshot())
    }

    pub fn navigate(&mut self, url: &str) -> Result<BrowserSnapshot, String> {
        if !synthetic_url_allowed(url) {
            return Err("navigation_blocked".into());
        }
        if url.ends_with("/synthetic/next.html") {
            self.page.url = url.to_owned();
            self.page.title = "合成第二页".into();
            self.page.status = "arrived".into();
            self.page.name.clear();
        } else if url.ends_with("/synthetic/index.html") {
            self.page.url = url.to_owned();
            self.page.title = "合成首页".into();
            self.page.status = "idle".into();
        } else {
            return Err("navigation_blocked".into());
        }
        Ok(self.snapshot())
    }
}

fn snapshot_for(page: &Page) -> BrowserSnapshot {
    let mut elements = Vec::new();
    if page.title == "合成首页" {
        elements.push(element("title", "h1", "合成首页", None, None));
        elements.push(element("status", "p", &page.status, None, None));
        elements.push(element("go", "button", "继续", None, None));
        elements.push(element(
            "name",
            "input",
            "",
            Some(page.name.clone()),
            None,
        ));
        elements.push(element(
            "next",
            "a",
            "下一页",
            None,
            Some("/synthetic/next.html".into()),
        ));
    } else {
        elements.push(element("title", "h1", "合成第二页", None, None));
        elements.push(element("status", "p", &page.status, None, None));
        elements.push(element("back", "button", "返回", None, None));
    }
    BrowserSnapshot {
        url: page.url.clone(),
        title: page.title.clone(),
        text: format!("{} {} {}", page.title, page.status, page.name)
            .trim()
            .to_owned(),
        elements,
    }
}

fn element(
    id: &str,
    tag: &str,
    text: &str,
    value: Option<String>,
    href: Option<String>,
) -> BrowserElement {
    BrowserElement {
        id: id.into(),
        tag: tag.into(),
        text: text.into(),
        value,
        href,
    }
}

pub fn fixture_catalog() -> HashMap<&'static str, &'static str> {
    HashMap::from([
        ("/synthetic/index.html", INDEX_HTML),
        ("/synthetic/next.html", NEXT_HTML),
    ])
}
